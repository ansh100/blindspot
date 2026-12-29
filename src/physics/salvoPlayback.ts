import { RADAR_PRESETS } from '../data/radarPresets';
import type {
  AtmospherePreset,
  AttackAxis,
  DefendedTarget,
  FiringDoctrine,
  GeoPoint,
  PathAnalysisResult,
  PathSample,
  RadarSite,
  SalvoInterceptorFlight,
  SalvoPayloadOutcome,
  SalvoPayloadTrack,
  SalvoPlaybackConfig,
  SalvoPlaybackResult,
  StandoffJammer,
  TargetProfile,
  ThreatProfile,
} from '../types';
import { canSamReceiveRemoteCue, evaluateIaccsConnectivity } from './c2Network';
import { DOPPLER_NOTCH_SCAN_DROP_THRESHOLD } from './constants';
import {
  ACTIVE_IACCS_HANDOFF_SEC,
  BDA_DELAY_SEC,
  precomputeRouteKinematics,
  SCAN_REVISIT_SEC,
  simulateInterceptorFlyout,
} from './engagementEngine';
import { EMCON_AMBUSH_RANGE_FRAC, EMCON_WARMUP_SEC } from './ewMath';
import { analyzeAttackPath } from './intercept';
import {
  computeDopplerNotchFactor,
  computePeakEffectiveRangeKm,
  computeTargetAspectDeg,
  haversineDistanceMeters,
  radarAltitudeMsl,
} from './radarMath';
import type { ElevationSampler } from './terrarium';

export const DEFAULT_SALVO_CONFIG: SalvoPlaybackConfig = {
  payloadCount: 1,
  decoyCount: 0,
  spacingMode: 'tight_3s',
};

export const MAX_SALVO_PAYLOADS = 12;
export const MAX_SALVO_DECOYS = 4;

const CHANNEL_RESET_BUFFER_SEC = 0.5;
const SSL_SECOND_ROUND_STAGGER_SEC = 1.5;

export interface SalvoPlaybackOptions {
  readonly secondaryAxes?: readonly AttackAxis[];
  readonly defendedTarget?: DefendedTarget | null;
  readonly effectiveKeepOutKm?: number;
  readonly networkedIaccs?: boolean;
  readonly doctrine?: FiringDoctrine;
  readonly atmosphere?: AtmospherePreset;
  readonly standoffJammer?: StandoffJammer | null;
  readonly selfProtectionJamming?: boolean;
  readonly shouldCancel?: () => boolean;
}

interface AxisPrepared {
  readonly axisId: string;
  readonly waypoints: readonly GeoPoint[];
  readonly path: PathAnalysisResult;
  readonly kin: ReturnType<typeof precomputeRouteKinematics>;
  readonly totDelaySec: number;
}

interface BatteryPoolEntry {
  readonly radar: RadarSite;
  readonly groundElevM: number;
  readonly antennaAltMsl: number;
  readonly engagementRangeM: number;
  remainingAmmo: number;
  readonly channelBusyUntil: number[];
}

interface PayloadScheduleItem {
  readonly id: string;
  readonly label: string;
  readonly axisIndex: number;
  readonly axisId: string;
  readonly isDecoy: boolean;
  readonly launchTimeSec: number;
  readonly arrivalTimeSec: number;
  readonly waypoints: readonly GeoPoint[];
}

function allocateEvenly(total: number, buckets: number): number[] {
  if (buckets <= 0 || total <= 0) {
    return new Array<number>(Math.max(0, buckets)).fill(0);
  }
  const base = Math.floor(total / buckets);
  const rem = total % buckets;
  return Array.from({ length: buckets }, (_, i) => base + (i < rem ? 1 : 0));
}

function reserveChannelAt(
  channelFreeTimes: number[],
  launchAbsSec: number,
  releaseAbsSec: number,
): number {
  let chosen = -1;
  let earliest = Number.POSITIVE_INFINITY;
  for (let i = 0; i < channelFreeTimes.length; i++) {
    const freeAt = channelFreeTimes[i] ?? Number.POSITIVE_INFINITY;
    if (freeAt <= launchAbsSec && freeAt < earliest) {
      earliest = freeAt;
      chosen = i;
    }
  }
  if (chosen >= 0) {
    channelFreeTimes[chosen] = releaseAbsSec;
  }
  return chosen;
}

function findFirstLockWindowForBattery(
  samples: readonly PathSample[],
  battery: BatteryPoolEntry,
  allRadarsById: ReadonlyMap<string, RadarSite>,
  c2Conn: ReturnType<typeof evaluateIaccsConnectivity>,
  networkedIaccs: boolean,
  threatSpeedMps: number,
): {
  readonly startTimeSec: number;
  readonly endTimeSec: number;
  readonly launchRelTimeSec: number;
  readonly isRemoteCued: boolean;
  readonly cueingLabel: string | null;
} | null {
  let winStart: number | null = null;
  let winEnd = 0;
  let firstIsRemote = false;
  let firstCueLabel: string | null = null;
  let ambushPopup = false;

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!;
    const locked = s.lockingRadarIds.includes(battery.radar.id);
    const horizM = haversineDistanceMeters(battery.radar.position, s.position);

    const extSensorIds = networkedIaccs
      ? s.detectingRadarIds.filter((rid) => {
          const rObj = allRadarsById.get(rid);
          if (!rObj) return false;
          const cat = RADAR_PRESETS[rObj.presetId].category;
          return cat === 'ewr' || cat === 'airborne';
        })
      : [];
    const hasExtCue =
      extSensorIds.length > 0 && canSamReceiveRemoteCue(c2Conn, battery.radar.id, extSensorIds);
    const isAmbush = battery.radar.emconMode === 'ambush' && hasExtCue;
    const silenced = isAmbush && horizM > EMCON_AMBUSH_RANGE_FRAC * battery.engagementRangeM;

    const isRemote = s.remoteLockingRadarIds.includes(battery.radar.id);
    const remoteAllowed =
      !isRemote ||
      (networkedIaccs && canSamReceiveRemoteCue(c2Conn, battery.radar.id, s.detectingRadarIds));

    // Check Doppler notch for organic locks
    let notched = false;
    if (locked && !isRemote) {
      const aglM = Math.max(0, s.targetAltitudeMsl - s.terrainElevationM);
      const aspectDeg = computeTargetAspectDeg(s.position, s.headingDeg, battery.radar.position);
      const f = computeDopplerNotchFactor(
        battery.radar.radarBand,
        aglM,
        s.terrainElevationM,
        threatSpeedMps,
        aspectDeg,
      );
      if (f < DOPPLER_NOTCH_SCAN_DROP_THRESHOLD) {
        notched = true;
      }
    }

    if (locked && !silenced && remoteAllowed && !notched) {
      if (winStart === null) {
        winStart = s.timeSec;
        firstIsRemote = isRemote;
        firstCueLabel = isRemote ? (s.cueingSensorLabels[0] ?? 'IACCS') : null;
        ambushPopup = isAmbush;
      }
      winEnd = s.timeSec;
    } else if (winStart !== null) {
      const waitSec = Math.max(
        2.0,
        battery.radar.reactionTimeSec +
          (firstIsRemote ? ACTIVE_IACCS_HANDOFF_SEC : 0) +
          (ambushPopup ? EMCON_WARMUP_SEC : 0),
      );
      const launchRel = winStart + waitSec;
      if (launchRel <= winEnd) {
        return {
          startTimeSec: winStart,
          endTimeSec: winEnd,
          launchRelTimeSec: launchRel,
          isRemoteCued: firstIsRemote,
          cueingLabel: firstCueLabel,
        };
      }
      winStart = null;
    }
  }

  if (winStart !== null) {
    const waitSec = Math.max(
      2.0,
      battery.radar.reactionTimeSec +
        (firstIsRemote ? ACTIVE_IACCS_HANDOFF_SEC : 0) +
        (ambushPopup ? EMCON_WARMUP_SEC : 0),
    );
    const launchRel = winStart + waitSec;
    if (launchRel <= winEnd) {
      return {
        startTimeSec: winStart,
        endTimeSec: winEnd,
        launchRelTimeSec: launchRel,
        isRemoteCued: firstIsRemote,
        cueingLabel: firstCueLabel,
      };
    }
  }

  return null;
}

/**
 * Pure deterministic multi-payload 3D ENU salvo playback solver.
 *
 * Distributes `payloadCount` real payloads and `decoyCount` decoys across all active `1–4`
 * attack axes with TOT alignment + intra-wave stagger, and resolves real 3D Proportional
 * Navigation interceptor engagements against the shared SAM battery pool (channels, magazines,
 * firing doctrine, IACCS C2 graph, EMCON Ambush, atmosphere, EW burn-through, and Keep-Out).
 */
export function runMultiPayloadPlayback(
  waypoints: readonly GeoPoint[],
  radars: readonly RadarSite[],
  target: TargetProfile,
  threat: ThreatProfile,
  config: SalvoPlaybackConfig,
  sampleElevation: ElevationSampler,
  options?: SalvoPlaybackOptions,
): SalvoPlaybackResult | null {
  if (waypoints.length < 2) {
    return null;
  }

  const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const shouldCancel = options?.shouldCancel;
  const payloadCount = Math.max(1, Math.min(MAX_SALVO_PAYLOADS, Math.floor(config.payloadCount)));
  const decoyCount = Math.max(0, Math.min(MAX_SALVO_DECOYS, Math.floor(config.decoyCount)));
  const stepSec = config.spacingMode === 'staggered_8s' ? 8 : 3;

  const defendedTarget = options?.defendedTarget ?? null;
  const effectiveKeepOutKm = Math.max(0, options?.effectiveKeepOutKm ?? 0);
  const keepOutM = effectiveKeepOutKm * 1000;
  const networkedIaccs = options?.networkedIaccs ?? false;
  const doctrine: FiringDoctrine = options?.doctrine ?? 'shoot_shoot_look';
  const atmosphere: AtmospherePreset = options?.atmosphere ?? 'standard';
  const standoffJammer = options?.standoffJammer ?? null;
  const selfProtectionJamming = options?.selfProtectionJamming ?? false;
  const threatSpeedMps = Math.max(1, (threat.speedKmh * 1000) / 3600);

  const c2Conn = evaluateIaccsConnectivity(radars);
  const radarById = new Map<string, RadarSite>();
  for (const r of radars) radarById.set(r.id, r);

  // 1. Prepare all active axes (Axis 1 + up to 3 valid secondary axes)
  const axisDefs: { readonly id: string; readonly waypoints: readonly GeoPoint[] }[] = [
    { id: 'axis-1', waypoints },
  ];
  for (const sec of (options?.secondaryAxes ?? []).slice(0, 3)) {
    if (sec.waypoints.length >= 2) {
      axisDefs.push({ id: sec.id, waypoints: sec.waypoints });
    }
  }

  const rawAxes: {
    readonly axisId: string;
    readonly waypoints: readonly GeoPoint[];
    readonly path: PathAnalysisResult;
    readonly kin: ReturnType<typeof precomputeRouteKinematics>;
  }[] = [];

  for (const def of axisDefs) {
    if (shouldCancel?.()) return null;
    const path = analyzeAttackPath(def.waypoints, radars, target, threat, sampleElevation, {
      sampleCount: 220,
      networkedIaccs,
      engagementMode: 'fast_screening',
      defendedTarget,
      effectiveKeepOutKm,
      atmosphere,
      standoffJammer,
      selfProtectionJamming,
      shouldCancel,
    });
    if (!path) return null;
    rawAxes.push({
      axisId: def.id,
      waypoints: def.waypoints,
      path,
      kin: precomputeRouteKinematics(path.samples),
    });
  }

  const maxAxisDurationSec = Math.max(...rawAxes.map((a) => a.path.totalDurationSec));
  const axes: readonly AxisPrepared[] = rawAxes.map((a) => ({
    ...a,
    totDelaySec: Math.max(0, maxAxisDurationSec - a.path.totalDurationSec),
  }));

  // 2. Build shared SAM battery pool sorted outer-tier first
  const batteryPool: BatteryPoolEntry[] = [];
  for (const radar of radars) {
    if (!radar.enabled) continue;
    const cat = RADAR_PRESETS[radar.presetId].category;
    if (
      cat === 'airborne' ||
      cat === 'ewr' ||
      cat === 'c2' ||
      radar.missileSpeedMps <= 0 ||
      radar.magazineSize <= 0 ||
      radar.maxChannels <= 0
    ) {
      continue;
    }
    const gElev = sampleElevation(radar.position);
    const antMsl = radarAltitudeMsl(radar, gElev);
    const effRangeM = computePeakEffectiveRangeKm(radar, target.rcsM2, threat, atmosphere) * 1000;
    const engRangeM = (radar.engagementRangeKm > 0 ? radar.engagementRangeKm : radar.refRangeKm) * 1000;
    if (effRangeM <= 0 || engRangeM <= 0) continue;
    if (radar.mountReference === 'msl' && antMsl <= gElev) continue;

    batteryPool.push({
      radar,
      groundElevM: gElev,
      antennaAltMsl: antMsl,
      engagementRangeM: engRangeM,
      remainingAmmo: radar.magazineSize,
      channelBusyUntil: Array.from({ length: radar.maxChannels }, () => Number.NEGATIVE_INFINITY),
    });
  }
  batteryPool.sort((a, b) => b.engagementRangeM - a.engagementRangeM);

  // Precompute earliest eligible lock window per (axis, battery)
  const axisBatteryWindows = axes.map((ax) =>
    batteryPool.map((bat) =>
      findFirstLockWindowForBattery(
        ax.path.samples,
        bat,
        radarById,
        c2Conn,
        networkedIaccs,
        threatSpeedMps,
      ),
    ),
  );

  // 3. Distribute real payloads + leading decoys across active axes with TOT sync + stagger
  const realPerAxis = allocateEvenly(payloadCount, axes.length);
  const decoyPerAxis = allocateEvenly(decoyCount, axes.length);

  const schedule: PayloadScheduleItem[] = [];
  let realSeq = 1;
  let decoySeq = 1;

  for (let axIdx = 0; axIdx < axes.length; axIdx++) {
    const ax = axes[axIdx]!;
    const nDecoy = decoyPerAxis[axIdx] ?? 0;
    const nReal = realPerAxis[axIdx] ?? 0;
    // Place decoys leading the wave so they realistically soak early channels & rounds
    let slot = 0;
    for (let d = 0; d < nDecoy; d++) {
      const launchTimeSec = ax.totDelaySec + slot * stepSec;
      schedule.push({
        id: `d-${decoySeq}`,
        label: `D${decoySeq}`,
        axisIndex: axIdx,
        axisId: ax.axisId,
        isDecoy: true,
        launchTimeSec,
        arrivalTimeSec: launchTimeSec + ax.path.totalDurationSec,
        waypoints: ax.waypoints,
      });
      decoySeq += 1;
      slot += 1;
    }
    for (let r = 0; r < nReal; r++) {
      const launchTimeSec = ax.totDelaySec + slot * stepSec;
      schedule.push({
        id: `p-${realSeq}`,
        label: `W${realSeq}`,
        axisIndex: axIdx,
        axisId: ax.axisId,
        isDecoy: false,
        launchTimeSec,
        arrivalTimeSec: launchTimeSec + ax.path.totalDurationSec,
        waypoints: ax.waypoints,
      });
      realSeq += 1;
      slot += 1;
    }
  }

  // Sort chronologically by expected arrival / launch so shared channels contend in real time
  schedule.sort((a, b) => a.arrivalTimeSec - b.arrivalTimeSec || a.launchTimeSec - b.launchTimeSec);

  // 4. Sequentially resolve 3D ENU interceptor flyouts against the shared SAM pool
  const resolvedPayloads: SalvoPayloadTrack[] = [];
  const allFlights: SalvoInterceptorFlight[] = [];
  let flightSeq = 1;
  let interceptedRealCount = 0;
  let lateKeepOutRealCount = 0;
  let leakerRealCount = 0;
  let decoysEngagedCount = 0;

  for (const item of schedule) {
    if (shouldCancel?.()) return null;

    const ax = axes[item.axisIndex]!;
    const winList = axisBatteryWindows[item.axisIndex] ?? [];

    let outcome: SalvoPayloadOutcome = 'leaker';
    let interceptTimeSec: number | null = null;
    let interceptPosition: GeoPoint | null = null;
    let interceptedByRadarId: string | null = null;
    let interceptedByRadarLabel: string | null = null;
    let decoyEngaged = false;

    for (let bIdx = 0; bIdx < batteryPool.length; bIdx++) {
      const bat = batteryPool[bIdx]!;
      const win = winList[bIdx];
      if (!win) continue;
      if (bat.remainingAmmo <= 0) continue;

      // Advance launch time if all channels are currently busy, as long as we stay inside lock window
      let launchRelSec = win.launchRelTimeSec;
      const earliestFreeAbs = Math.min(...bat.channelBusyUntil);
      const desiredAbs = item.launchTimeSec + launchRelSec;
      if (earliestFreeAbs > desiredAbs) {
        const shiftedRel = earliestFreeAbs - item.launchTimeSec + 0.25;
        if (shiftedRel > win.endTimeSec) {
          continue;
        }
        launchRelSec = shiftedRel;
      }

      const fly1 = simulateInterceptorFlyout({
        interceptorId: `salvo-flt-${flightSeq}`,
        battery: bat.radar,
        batteryGroundElevM: bat.groundElevM,
        launchTimeSec: launchRelSec,
        engagedViaDatalink: win.isRemoteCued,
        cueingSensorLabel: win.cueingLabel,
        networkedIaccs,
        threat,
        kin: ax.kin,
        sampleElevation,
        atmosphere,
        dtSec: 1.0,
        recordTrack: true,
      });

      const absLaunch1 = item.launchTimeSec + launchRelSec;
      const absRelease1 = item.launchTimeSec + fly1.channelReleaseTimeSec + CHANNEL_RESET_BUFFER_SEC;
      const chIdx = reserveChannelAt(bat.channelBusyUntil, absLaunch1, absRelease1);
      if (chIdx < 0) {
        continue;
      }

      bat.remainingAmmo -= 1;
      flightSeq += 1;
      if (item.isDecoy) decoyEngaged = true;

      const shiftFlight = (
        base: typeof fly1.flight,
        offsetSec: number,
      ): SalvoInterceptorFlight => ({
        ...base,
        launchTimeSec: base.launchTimeSec + offsetSec,
        pitbullTimeSec: base.pitbullTimeSec !== null ? base.pitbullTimeSec + offsetSec : null,
        endTimeSec: base.endTimeSec + offsetSec,
        track: base.track.map((tp) => ({
          ...tp,
          timeSec: tp.timeSec + offsetSec,
        })),
        targetPayloadId: item.id,
        absLaunchTimeSec: base.launchTimeSec + offsetSec,
        absEndTimeSec: base.endTimeSec + offsetSec,
      });

      allFlights.push(shiftFlight(fly1.flight, item.launchTimeSec));

      // Doctrine: SSL launches a paired 2nd staggered round (+1.5 s) if ammo allows
      let bestHitFly = fly1.flight.outcome === 'hit' ? fly1 : null;
      if (doctrine === 'shoot_shoot_look' && bat.remainingAmmo > 0) {
        const launchRel2 = launchRelSec + SSL_SECOND_ROUND_STAGGER_SEC;
        if (launchRel2 <= win.endTimeSec) {
          const fly2 = simulateInterceptorFlyout({
            interceptorId: `salvo-flt-${flightSeq}`,
            battery: bat.radar,
            batteryGroundElevM: bat.groundElevM,
            launchTimeSec: launchRel2,
            engagedViaDatalink: win.isRemoteCued,
            cueingSensorLabel: win.cueingLabel,
            networkedIaccs,
            threat,
            kin: ax.kin,
            sampleElevation,
            atmosphere,
            dtSec: 1.0,
            recordTrack: true,
          });
          bat.remainingAmmo -= 1;
          flightSeq += 1;
          const absRelease2 = item.launchTimeSec + fly2.channelReleaseTimeSec + CHANNEL_RESET_BUFFER_SEC;
          bat.channelBusyUntil[chIdx] = Math.max(bat.channelBusyUntil[chIdx] ?? 0, absRelease2);
          allFlights.push(shiftFlight(fly2.flight, item.launchTimeSec));
          if (!bestHitFly && fly2.flight.outcome === 'hit') {
            bestHitFly = fly2;
          }
        }
      } else if (doctrine === 'shoot_look_shoot' && !bestHitFly && bat.remainingAmmo > 0) {
        const launchRel2 = fly1.flight.endTimeSec + BDA_DELAY_SEC;
        if (launchRel2 <= win.endTimeSec) {
          const fly2 = simulateInterceptorFlyout({
            interceptorId: `salvo-flt-${flightSeq}`,
            battery: bat.radar,
            batteryGroundElevM: bat.groundElevM,
            launchTimeSec: launchRel2,
            engagedViaDatalink: win.isRemoteCued,
            cueingSensorLabel: win.cueingLabel,
            networkedIaccs,
            threat,
            kin: ax.kin,
            sampleElevation,
            atmosphere,
            dtSec: 1.0,
            recordTrack: true,
          });
          bat.remainingAmmo -= 1;
          flightSeq += 1;
          const absRelease2 = item.launchTimeSec + fly2.channelReleaseTimeSec + CHANNEL_RESET_BUFFER_SEC;
          bat.channelBusyUntil[chIdx] = Math.max(bat.channelBusyUntil[chIdx] ?? 0, absRelease2);
          allFlights.push(shiftFlight(fly2.flight, item.launchTimeSec));
          if (fly2.flight.outcome === 'hit') {
            bestHitFly = fly2;
          }
        }
      }

      if (bestHitFly && bestHitFly.interceptPosition) {
        const absHitTime = item.launchTimeSec + bestHitFly.flight.endTimeSec;
        const insideKeepOut =
          keepOutM > 0 &&
          defendedTarget !== null &&
          haversineDistanceMeters(bestHitFly.interceptPosition, defendedTarget.position) <= keepOutM;

        if (!insideKeepOut) {
          outcome = 'intercepted';
          interceptTimeSec = absHitTime;
          interceptPosition = bestHitFly.interceptPosition;
          interceptedByRadarId = bat.radar.id;
          interceptedByRadarLabel = bat.radar.label;
          break;
        } else if (outcome !== 'late_hit_keepout') {
          outcome = 'late_hit_keepout';
          interceptTimeSec = absHitTime;
          interceptPosition = bestHitFly.interceptPosition;
          interceptedByRadarId = bat.radar.id;
          interceptedByRadarLabel = bat.radar.label;
          // Continue checking if another battery achieved an outer-keep-out intercept; otherwise keep late hit
        }
      }
    }

    if (item.isDecoy) {
      if (decoyEngaged) decoysEngagedCount += 1;
    } else if (outcome === 'intercepted') {
      interceptedRealCount += 1;
    } else if (outcome === 'late_hit_keepout') {
      lateKeepOutRealCount += 1;
    } else {
      leakerRealCount += 1;
    }

    resolvedPayloads.push({
      id: item.id,
      label: item.label,
      axisId: item.axisId,
      axisIndex: item.axisIndex,
      isDecoy: item.isDecoy,
      launchTimeSec: item.launchTimeSec,
      arrivalTimeSec: item.arrivalTimeSec,
      outcome,
      interceptTimeSec,
      interceptPosition,
      interceptedByRadarId,
      interceptedByRadarLabel,
      waypoints: item.waypoints,
    });
  }

  const totalDurationSec = Math.max(
    SCAN_REVISIT_SEC,
    ...resolvedPayloads.map((p) => p.arrivalTimeSec),
    ...allFlights.map((f) => f.absEndTimeSec),
  );

  const computeTimeMs = Math.round(
    (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startMs,
  );

  return {
    config: { payloadCount, decoyCount, spacingMode: config.spacingMode },
    totalDurationSec,
    payloads: resolvedPayloads,
    interceptorFlights: allFlights,
    totalRealPayloads: payloadCount,
    interceptedRealCount,
    lateKeepOutRealCount,
    leakerRealCount,
    decoysEngagedCount,
    totalInterceptorsFired: allFlights.length,
    computeTimeMs,
  };
}
