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
import { isBallisticThreat, type TimeIndexedTrajectorySample } from './ballisticProfile';
import { canSamReceiveRemoteCue, evaluateIaccsConnectivity } from './c2Network';
import {
  hasActiveCuasCoverageForRoute,
  isCuasSoftKillBattery,
  shouldLongRangeSamHoldFireForCuas,
} from './cuasMath';
import { DOPPLER_NOTCH_SCAN_DROP_THRESHOLD } from './constants';
import {
  ACTIVE_IACCS_HANDOFF_SEC,
  BDA_DELAY_SEC,
  precomputeRouteKinematics,
  SCAN_REVISIT_SEC,
  simulateInterceptorFlyout,
  type FlyoutSimulationResult,
} from './engagementEngine';
import { EMCON_AMBUSH_RANGE_FRAC, EMCON_WARMUP_SEC } from './ewMath';
import { analyzeAttackPath } from './intercept';
import { createMulberry32 } from './monteCarlo';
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
  readonly seed?: number;
  /**
   * When true, applies seeded Mulberry32 Pk + common-mode failure rolls per interceptor round.
   * Defaults to true for multi-payload salvos (`payloadCount > 1 || decoyCount > 0`) and
   * false for single-payload (`1w + 0d`) so 1-shot mode preserves 1:1 kinematic parity with
   * deterministic `analyzeAttackPath`.
   */
  readonly useSeededPk?: boolean;
  readonly shouldCancel?: () => boolean;
}

interface AxisPrepared {
  readonly axisId: string;
  readonly waypoints: readonly GeoPoint[];
  readonly path: PathAnalysisResult;
  readonly kin: ReturnType<typeof precomputeRouteKinematics>;
  readonly totDelaySec: number;
  readonly trajectorySamples?: readonly TimeIndexedTrajectorySample[];
}

interface BatteryPoolEntry {
  readonly radar: RadarSite;
  readonly groundElevM: number;
  readonly antennaAltMsl: number;
  readonly engagementRangeM: number;
  remainingAmmo: number;
  readonly channelBusyUntil: number[];
}

interface BatteryLockWindow {
  readonly startTimeSec: number;
  readonly endTimeSec: number;
  readonly launchRelTimeSec: number;
  readonly isRemoteCued: boolean;
  readonly cueingLabel: string | null;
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

/**
 * Finds ALL valid lock windows along a route for a specific battery (supporting
 * mountain ridge re-masking and re-acquisition closer to the defended asset).
 */
function findLockWindowsForBattery(
  samples: readonly PathSample[],
  battery: BatteryPoolEntry,
  allRadarsById: ReadonlyMap<string, RadarSite>,
  c2Conn: ReturnType<typeof evaluateIaccsConnectivity>,
  networkedIaccs: boolean,
  threatSpeedMps: number,
): readonly BatteryLockWindow[] {
  const windows: BatteryLockWindow[] = [];
  let winStart: number | null = null;
  let winEnd = 0;
  let firstIsRemote = false;
  let firstCueLabel: string | null = null;
  let ambushPopup = false;

  const flushWindow = (): void => {
    if (winStart === null) return;
    const waitSec = Math.max(
      2.0,
      battery.radar.reactionTimeSec +
        (firstIsRemote ? ACTIVE_IACCS_HANDOFF_SEC : 0) +
        (ambushPopup ? EMCON_WARMUP_SEC : 0),
    );
    const launchRel = winStart + waitSec;
    if (launchRel <= winEnd) {
      windows.push({
        startTimeSec: winStart,
        endTimeSec: winEnd,
        launchRelTimeSec: launchRel,
        isRemoteCued: firstIsRemote,
        cueingLabel: firstCueLabel,
      });
    }
    winStart = null;
  };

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

    // Check Pulse-Doppler ground-clutter notch for organic locks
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
      flushWindow();
    }
  }

  flushWindow();
  return windows;
}

function shiftAndConvertFlight(
  base: FlyoutSimulationResult['flight'],
  offsetSec: number,
  targetPayloadId: string,
  overrideOutcome?: FlyoutSimulationResult['flight']['outcome'],
  truncateAtAbsTimeSec?: number,
): SalvoInterceptorFlight {
  const shiftedLaunch = Number((base.launchTimeSec + offsetSec).toFixed(2));
  const rawEnd = Number((base.endTimeSec + offsetSec).toFixed(2));
  const finalEnd =
    truncateAtAbsTimeSec !== undefined && truncateAtAbsTimeSec < rawEnd
      ? Number(Math.max(shiftedLaunch + 0.5, truncateAtAbsTimeSec).toFixed(2))
      : rawEnd;

  const shiftedTrack = base.track
    .map((tp) => ({
      ...tp,
      timeSec: Number((tp.timeSec + offsetSec).toFixed(2)),
    }))
    .filter((tp) => tp.timeSec <= finalEnd + 0.05);

  const shiftedPitbull =
    base.pitbullTimeSec !== null && base.pitbullTimeSec + offsetSec <= finalEnd
      ? Number((base.pitbullTimeSec + offsetSec).toFixed(2))
      : null;

  return {
    ...base,
    outcome: overrideOutcome ?? base.outcome,
    launchTimeSec: shiftedLaunch,
    pitbullTimeSec: shiftedPitbull,
    endTimeSec: finalEnd,
    track: shiftedTrack.length >= 2 ? shiftedTrack : base.track.slice(0, 2).map((tp) => ({
      ...tp,
      timeSec: Number((tp.timeSec + offsetSec).toFixed(2)),
    })),
    targetPayloadId,
    absLaunchTimeSec: shiftedLaunch,
    absEndTimeSec: finalEnd,
  };
}

/**
 * Pure deterministic multi-payload 3D salvo playback engine.
 * Distributes `payloadCount` real weapons + `decoyCount` decoys across all active axes with
 * TOT synchronization, executes real 3D ENU PN flyouts (`dtSec = 0.5`, sub-step CPA) against
 * the shared SAM battery pool with ARH Pitbull channel release, chronological multi-tier
 * layered fallback, seeded Mulberry32 Pk + common-mode failure rolls, and threat-aware Keep-Out.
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
  const seed = (options?.seed ?? 4242) >>> 0;
  const useSeededPk = options?.useSeededPk ?? (payloadCount > 1 || decoyCount > 0);
  const rng = createMulberry32(seed);
  const threatSpeedMps = Math.max(1, (threat.speedKmh * 1000) / 3600);
  const ballisticMode = isBallisticThreat(threat);
  const flyoutDtSec = ballisticMode ? 0.25 : 0.5;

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
  const axes: readonly AxisPrepared[] = rawAxes.map((a) => {
    let trajectorySamples: TimeIndexedTrajectorySample[] | undefined;
    if (ballisticMode && a.path.samples.length >= 2) {
      const src = a.path.samples;
      const stride = Math.max(1, Math.floor(src.length / 90));
      const decimated: TimeIndexedTrajectorySample[] = [];
      for (let i = 0; i < src.length; i += stride) {
        const s = src[i]!;
        decimated.push({
          relTimeSec: Number(s.timeSec.toFixed(2)),
          position: s.position,
          headingDeg: s.headingDeg,
          altitudeMsl: Math.round(s.targetAltitudeMsl),
        });
      }
      const last = src[src.length - 1]!;
      if (decimated[decimated.length - 1]?.relTimeSec !== Number(last.timeSec.toFixed(2))) {
        decimated.push({
          relTimeSec: Number(last.timeSec.toFixed(2)),
          position: last.position,
          headingDeg: last.headingDeg,
          altitudeMsl: Math.round(last.targetAltitudeMsl),
        });
      }
      trajectorySamples = decimated;
    }
    return {
      ...a,
      totDelaySec: Math.max(0, maxAxisDurationSec - a.path.totalDurationSec),
      trajectorySamples,
    };
  });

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

  // Precompute ALL eligible lock windows per (axis, battery), then flatten chronologically
  // so outer-tier -> mid-tier -> point-defense SHORAD engage in true spatial/temporal sequence!
  const axisCandidateEngagements = axes.map((ax) => {
    const candidates: { readonly bIdx: number; readonly win: BatteryLockWindow }[] = [];
    for (let bIdx = 0; bIdx < batteryPool.length; bIdx++) {
      const bat = batteryPool[bIdx]!;
      const wins = findLockWindowsForBattery(
        ax.path.samples,
        bat,
        radarById,
        c2Conn,
        networkedIaccs,
        threatSpeedMps,
      );
      for (const win of wins) {
        candidates.push({ bIdx, win });
      }
    }
    // Sort chronologically by earliest engagement time, breaking ties by outer-tier range first
    candidates.sort(
      (a, b) =>
        a.win.launchRelTimeSec - b.win.launchRelTimeSec ||
        (batteryPool[b.bIdx]?.engagementRangeM ?? 0) -
          (batteryPool[a.bIdx]?.engagementRangeM ?? 0),
    );
    return candidates;
  });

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

  // Sort chronologically by launch / arrival so shared channels contend in real time
  schedule.sort((a, b) => a.launchTimeSec - b.launchTimeSec || a.arrivalTimeSec - b.arrivalTimeSec);

  const resolveShotKill = (fly: FlyoutSimulationResult, commonModeFail: boolean): boolean => {
    if (fly.flight.outcome !== 'hit' || !fly.interceptPosition) {
      return false;
    }
    if (!useSeededPk) {
      return true;
    }
    if (commonModeFail) {
      return false;
    }
    return rng() < fly.flight.terminalPk;
  };

  // 4. Sequentially resolve 3D ENU interceptor flyouts across all tiers against the shared SAM pool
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
    const candidates = axisCandidateEngagements[item.axisIndex] ?? [];

    const cuasAmmoMap = new Map<string, number>();
    for (const bp of batteryPool) {
      if (isCuasSoftKillBattery(bp.radar)) {
        cuasAmmoMap.set(bp.radar.id, bp.remainingAmmo);
      }
    }
    const axisHasCuas = hasActiveCuasCoverageForRoute(radars, ax.path.samples, threat, cuasAmmoMap);

    let outcome: SalvoPayloadOutcome = 'leaker';
    let interceptTimeSec: number | null = null;
    let interceptPosition: GeoPoint | null = null;
    let interceptedByRadarId: string | null = null;
    let interceptedByRadarLabel: string | null = null;
    let decoyEngaged = false;

    for (const { bIdx, win } of candidates) {
      const bat = batteryPool[bIdx]!;
      if (bat.remainingAmmo <= 0) continue;
      if (shouldLongRangeSamHoldFireForCuas(bat.radar, threat, axisHasCuas)) {
        continue;
      }

      // If we already have a late hit inside Keep-Out, do not engage AFTER that late hit time
      if (
        interceptTimeSec !== null &&
        item.launchTimeSec + win.launchRelTimeSec >= interceptTimeSec
      ) {
        continue;
      }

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

      // 3D ENU PN flyout with continuous sub-step CPA (0.25 s for ballistic, 0.5 s for aerodynamic)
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
        dtSec: flyoutDtSec,
        recordTrack: true,
      });

      const absLaunch1 = item.launchTimeSec + launchRelSec;
      // ARH Pitbull releases fire-control channel at pitbullTimeSec; TVM/SARH/Command holds until endTimeSec
      const absRelease1 =
        item.launchTimeSec + fly1.channelReleaseTimeSec + CHANNEL_RESET_BUFFER_SEC;
      const chIdx = reserveChannelAt(bat.channelBusyUntil, absLaunch1, absRelease1);
      if (chIdx < 0) {
        continue;
      }

      bat.remainingAmmo -= 1;
      flightSeq += 1;
      if (item.isDecoy) decoyEngaged = true;

      // Correlated common-mode failure draw for this battery's salvo (matches monteCarlo.ts)
      const commonModeFail = useSeededPk && rng() < bat.radar.commonModeFailureRate;
      const hit1 = resolveShotKill(fly1, commonModeFail);

      const shifted1 = shiftAndConvertFlight(
        fly1.flight,
        item.launchTimeSec,
        item.id,
        fly1.flight.outcome === 'hit' && !hit1 ? 'missed' : undefined,
      );
      allFlights.push(shifted1);

      let winningFly: FlyoutSimulationResult | null = hit1 ? fly1 : null;

      if (doctrine === 'shoot_shoot_look' && bat.remainingAmmo > 0) {
        // Paired 2nd staggered round (+1.5 s) launched before Shot 1 arrives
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
            dtSec: flyoutDtSec,
            recordTrack: true,
          });
          bat.remainingAmmo -= 1;
          flightSeq += 1;
          const absRelease2 =
            item.launchTimeSec + fly2.channelReleaseTimeSec + CHANNEL_RESET_BUFFER_SEC;
          bat.channelBusyUntil[chIdx] = Math.max(bat.channelBusyUntil[chIdx] ?? 0, absRelease2);

          if (winningFly) {
            // Shot 1 already destroyed the payload: truncate Shot 2 cleanly at Shot 1's intercept time
            allFlights.push(
              shiftAndConvertFlight(
                fly2.flight,
                item.launchTimeSec,
                item.id,
                'missed',
                shifted1.absEndTimeSec,
              ),
            );
          } else {
            const hit2 = resolveShotKill(fly2, commonModeFail);
            allFlights.push(
              shiftAndConvertFlight(
                fly2.flight,
                item.launchTimeSec,
                item.id,
                fly2.flight.outcome === 'hit' && !hit2 ? 'missed' : undefined,
              ),
            );
            if (hit2) {
              winningFly = fly2;
            }
          }
        }
      } else if (doctrine === 'shoot_look_shoot' && !winningFly && bat.remainingAmmo > 0) {
        // Shoot-Look-Shoot: re-engage after Shot 1 outcome + BDA delay if still in lock window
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
            dtSec: flyoutDtSec,
            recordTrack: true,
          });
          bat.remainingAmmo -= 1;
          flightSeq += 1;
          const absRelease2 =
            item.launchTimeSec + fly2.channelReleaseTimeSec + CHANNEL_RESET_BUFFER_SEC;
          bat.channelBusyUntil[chIdx] = Math.max(bat.channelBusyUntil[chIdx] ?? 0, absRelease2);

          const slsCommonModeFail = useSeededPk && rng() < bat.radar.commonModeFailureRate;
          const hit2 = resolveShotKill(fly2, slsCommonModeFail);
          allFlights.push(
            shiftAndConvertFlight(
              fly2.flight,
              item.launchTimeSec,
              item.id,
              fly2.flight.outcome === 'hit' && !hit2 ? 'missed' : undefined,
            ),
          );
          if (hit2) {
            winningFly = fly2;
          }
        }
      }

      if (winningFly && winningFly.interceptPosition) {
        const absHitTime = Number((item.launchTimeSec + winningFly.flight.endTimeSec).toFixed(2));
        const insideKeepOut =
          keepOutM > 0 &&
          defendedTarget !== null &&
          haversineDistanceMeters(winningFly.interceptPosition, defendedTarget.position) <=
            keepOutM;

        if (!insideKeepOut) {
          outcome = 'intercepted';
          interceptTimeSec = absHitTime;
          interceptPosition = winningFly.interceptPosition;
          interceptedByRadarId = bat.radar.id;
          interceptedByRadarLabel = bat.radar.label;
          break;
        } else if (outcome !== 'late_hit_keepout' || (interceptTimeSec !== null && absHitTime < interceptTimeSec)) {
          outcome = 'late_hit_keepout';
          interceptTimeSec = absHitTime;
          interceptPosition = winningFly.interceptPosition;
          interceptedByRadarId = bat.radar.id;
          interceptedByRadarLabel = bat.radar.label;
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
      flightProfile: ax.path.flightProfile,
      apogeeMetersMsl: ax.path.apogeeMetersMsl,
      trajectorySamples: ax.trajectorySamples,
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
