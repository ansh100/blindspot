import { RADAR_PRESETS } from '../data/radarPresets';
import { DECOY_UNIT_COST_USD_K, THREAT_PRESETS } from '../data/threatPresets';
import type {
  AtmospherePreset,
  AttackAxis,
  AxisSimulationSummary,
  BatteryKillSummary,
  DefendedTarget,
  FailureReasonKey,
  GeoPoint,
  MonteCarloConfig,
  MonteCarloResult,
  MonteCarloTrialRecord,
  PathAnalysisResult,
  PathSample,
  RadarBand,
  RadarSite,
  StandoffJammer,
  TargetProfile,
  ThreatProfile,
  WilsonInterval,
} from '../types';
import { isBallisticThreat } from './ballisticProfile';
import {
  C2_SEAD_MAX_PROXIMITY_KM,
  canSamReceiveRemoteCue,
  evaluateIaccsConnectivity,
  type IaccsConnectivityResult,
  isC2Node,
} from './c2Network';
import {
  hasActiveCuasCoverageForRoute,
  isCuasSoftKillBattery,
  shouldLongRangeSamHoldFireForCuas,
} from './cuasMath';
import {
  BDA_DELAY_SEC,
  BDA_ERROR_RATE,
  computeManeuverNezFactor,
  computeScanPd,
  type FlyoutSimulationResult,
  precomputeRouteKinematics,
  SCAN_REVISIT_SEC,
  simulateInterceptorFlyout,
} from './engagementEngine';
import {
  BASE_SEAD_ARM_PK,
  computeSpjRangeFactor,
  EMCON_AMBUSH_RANGE_FRAC,
  EMCON_BLINK_ARM_PK_MOD,
  EMCON_BLINK_DURATION_SEC,
  EMCON_WARMUP_SEC,
  evaluateJammerOnRadar,
  jammerRangeFactorForAzimuth,
} from './ewMath';
import {
  analyzeAttackPath,
  IACCS_HANDOFF_LATENCY_SEC,
  IACCS_PK_MODIFIER,
  resolveEffectiveKeepOutKm,
  resolveKeepOutMode,
} from './intercept';
import {
  computeDopplerNotchFactor,
  computePeakEffectiveRangeKm,
  computeTargetAspectDeg,
  getAtmosphereParams,
  haversineDistanceMeters,
  initialBearingDeg,
  radarAltitudeMsl,
} from './radarMath';
import type { ElevationSampler } from './terrarium';

export interface MonteCarloRunOptions {
  readonly precomputedPath?: PathAnalysisResult;
  readonly secondaryAxes?: readonly AttackAxis[];
  readonly atmosphere?: AtmospherePreset;
  readonly standoffJammer?: StandoffJammer | null;
  readonly selfProtectionJamming?: boolean;
  readonly apogeeOverrideMeters?: number;
  readonly includeTrialRecords?: boolean;
  readonly shouldCancel?: () => boolean;
  readonly onProgress?: (completedTrials: number, totalTrials: number) => void;
}

interface WindowSampleMetric {
  readonly timeSec: number;
  readonly slantRangeM: number;
  readonly rangeRatio: number;
  readonly aglMeters: number;
  readonly insideKeepOut: boolean;
  readonly isRemoteCued: boolean;
  readonly cueingSensorIds: readonly string[];
  readonly notchFactor: number;
  readonly ambushPopup: boolean;
}

interface BatteryLockWindow {
  readonly batteryIndex: number;
  readonly startTimeSec: number;
  readonly endTimeSec: number;
  readonly samples: readonly WindowSampleMetric[];
}

interface ActiveSamBattery {
  readonly radar: RadarSite;
  readonly effectiveRangeM: number;
  readonly engagementRangeM: number;
  readonly groundElevM: number;
  readonly antennaAltMsl: number;
}

interface RaidEntity {
  readonly axisIndex: number;
  readonly isDecoy: boolean;
  readonly offsetSec: number;
  readonly sortArrivalSec: number;
}

interface PreparedAxisPlan {
  readonly axisId: string;
  readonly label: string;
  readonly waypoints: readonly GeoPoint[];
  readonly weaponShareWeight: number;
  readonly path: PathAnalysisResult;
  readonly kin: ReturnType<typeof precomputeRouteKinematics>;
  readonly lockWindows: readonly BatteryLockWindow[];
  readonly totLaunchDelaySec: number;
}

const WILSON_Z_95 = 1.96;
const CHANNEL_RESET_BUFFER_SEC = 0.5;
const REACTION_JITTER_HALF_SEC = 1.5;

/**
 * Deterministic 32-bit seeded PRNG (Mulberry32) producing floats in [0, 1).
 */
export function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Computes the 95% Wilson score confidence interval (percentages in [0, 100]).
 */
export function computeWilsonCi95(successes: number, total: number): WilsonInterval {
  if (total <= 0) {
    return { lowerPct: 0, upperPct: 0 };
  }
  const clampedSuccesses = Math.min(total, Math.max(0, successes));
  const pHat = clampedSuccesses / total;
  const z2 = WILSON_Z_95 * WILSON_Z_95;
  const denom = 1 + z2 / total;
  const center = (pHat + z2 / (2 * total)) / denom;
  const halfWidth =
    (WILSON_Z_95 / denom) * Math.sqrt((pHat * (1 - pHat)) / total + z2 / (4 * total * total));

  const lower = Math.max(0, Math.min(1, center - halfWidth)) * 100;
  const upper = Math.max(0, Math.min(1, center + halfWidth)) * 100;
  return {
    lowerPct: Number(lower.toFixed(1)),
    upperPct: Number(upper.toFixed(1)),
  };
}

/**
 * Smooth detection probability (Pd) tapering near outer 25% of RCS-scaled radar range.
 */
export function computeDetectionProbability(rangeRatio: number): number {
  if (!Number.isFinite(rangeRatio) || rangeRatio < 0 || rangeRatio > 1.0) {
    return 0;
  }
  if (rangeRatio <= 0.75) {
    return 0.98;
  }
  const t = (rangeRatio - 0.75) / 0.25;
  const smooth = 0.5 * (1 - Math.cos(Math.PI * t));
  return 0.98 - 0.43 * smooth;
}

/**
 * Dynamic single-shot kill probability (Pk) adjusted for outer slant range,
 * ultra-low-altitude ground clutter (< 150 m AGL), supersonic target speed (> 340 m/s),
 * maneuvering NEZ penalty against high-G fighters (7.5–9.0 G), and optional IACCS
 * remote-cueing cooperative guidance modifier (0.94x).
 */
export function computeDynamicPk(
  basePk: number,
  rangeRatio: number,
  aglMeters: number,
  speedMps: number,
  isRemoteCued = false,
  targetMaxManeuverG = 1.5,
  aspectCos = -1.0,
  radarBand: RadarBand = 's',
  atmosphere: AtmospherePreset = 'standard',
): number {
  if (basePk <= 0) {
    return 0;
  }
  const fRange =
    rangeRatio <= 0.75 ? 1.0 : Math.max(0.65, 1 - 0.35 * ((rangeRatio - 0.75) / 0.25));
  const fClutter =
    aglMeters >= 150 ? 1.0 : 0.75 + 0.25 * (Math.max(0, aglMeters) / 150);
  const fSpeed =
    speedMps <= 340 ? 1.0 : Math.max(0.75, 1 - 0.15 * ((speedMps - 340) / 340));
  const estTerminalEnergyRatio = Math.min(1, Math.max(0.3, 1.0 - 0.65 * Math.max(0, rangeRatio)));
  const fNez = computeManeuverNezFactor(
    targetMaxManeuverG,
    estTerminalEnergyRatio * 1000,
    1000,
    aspectCos,
  );
  const fRain = getAtmosphereParams(atmosphere).bandPkFactor[radarBand];
  const fDatalink = isRemoteCued ? IACCS_PK_MODIFIER : 1.0;

  return Math.min(
    0.95,
    Math.max(0.05, basePk * fRange * fClutter * fSpeed * fNez * fRain * fDatalink),
  );
}

function findSampleAtOrAfterTime(
  samples: readonly WindowSampleMetric[],
  targetTimeSec: number,
): WindowSampleMetric | null {
  let lo = 0;
  let hi = samples.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const item = samples[mid];
    if (!item) break;
    if (item.timeSec >= targetTimeSec) {
      best = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return best >= 0 ? (samples[best] ?? null) : null;
}

function findNearestSampleAtTime(
  samples: readonly WindowSampleMetric[],
  targetTimeSec: number,
): WindowSampleMetric | null {
  if (samples.length === 0) return null;
  const after = findSampleAtOrAfterTime(samples, targetTimeSec);
  if (after) return after;
  return samples[samples.length - 1] ?? null;
}

function extractBatteryLockWindows(
  pathSamples: readonly PathSample[],
  batteries: readonly ActiveSamBattery[],
  allRadars: readonly RadarSite[],
  threatSpeedMps: number,
  defendedTarget: DefendedTarget | null,
  effectiveKeepOutKm: number,
  networkedIaccs = false,
  c2Connectivity?: IaccsConnectivityResult,
): readonly BatteryLockWindow[] {
  const keepOutM = effectiveKeepOutKm > 0 && defendedTarget ? effectiveKeepOutKm * 1000 : 0;
  const radarById = new Map<string, RadarSite>();
  for (const r of allRadars) {
    radarById.set(r.id, r);
  }
  const windows: BatteryLockWindow[] = [];

  for (let bIdx = 0; bIdx < batteries.length; bIdx++) {
    const battery = batteries[bIdx];
    if (!battery) continue;

    let currentMetrics: WindowSampleMetric[] = [];

    for (let sIdx = 0; sIdx < pathSamples.length; sIdx++) {
      const sample = pathSamples[sIdx];
      if (!sample) continue;

      const isLockedByBattery = sample.lockingRadarIds.includes(battery.radar.id);
      const horizM = haversineDistanceMeters(battery.radar.position, sample.position);
      const externalSensorIds = networkedIaccs
        ? sample.detectingRadarIds.filter((rid) => {
            const rObj = radarById.get(rid);
            if (!rObj) return false;
            const cat = RADAR_PRESETS[rObj.presetId].category;
            return cat === 'ewr' || cat === 'airborne';
          })
        : [];
      const hasExternalSensor =
        externalSensorIds.length > 0 &&
        (!c2Connectivity || canSamReceiveRemoteCue(c2Connectivity, battery.radar.id, externalSensorIds));
      const ambushPopup = battery.radar.emconMode === 'ambush' && hasExternalSensor;
      const silencedByAmbush =
        ambushPopup && horizM > EMCON_AMBUSH_RANGE_FRAC * battery.engagementRangeM;

      if (isLockedByBattery && !silencedByAmbush) {
        const slantRangeM = Math.hypot(horizM, sample.targetAltitudeMsl - battery.antennaAltMsl);
        const denomRangeM = Math.max(1, Math.min(battery.engagementRangeM, battery.effectiveRangeM) || battery.engagementRangeM);
        const rangeRatio = Math.min(1, horizM / denomRangeM);
        const aglMeters = Math.max(0, sample.targetAltitudeMsl - sample.terrainElevationM);
        const insideKeepOut =
          keepOutM > 0 && defendedTarget !== null
            ? haversineDistanceMeters(sample.position, defendedTarget.position) <= keepOutM
            : false;
        const isRemoteCued = sample.remoteLockingRadarIds.includes(battery.radar.id);
        const cueingSensorIds = isRemoteCued ? [...sample.detectingRadarIds] : [];

        let notchFactor: number;
        if (!isRemoteCued) {
          const aspectDeg = computeTargetAspectDeg(
            sample.position,
            sample.headingDeg,
            battery.radar.position,
          );
          notchFactor = computeDopplerNotchFactor(
            battery.radar.radarBand,
            aglMeters,
            sample.terrainElevationM,
            threatSpeedMps,
            aspectDeg,
          );
        } else {
          // Under IACCS remote cueing, use the best (highest) non-notched detecting sensor factor
          let bestFactor = 0.3;
          for (const rid of sample.detectingRadarIds) {
            const sensor = radarById.get(rid);
            if (!sensor) continue;
            const aspectDeg = computeTargetAspectDeg(
              sample.position,
              sample.headingDeg,
              sensor.position,
            );
            const f = computeDopplerNotchFactor(
              sensor.radarBand,
              aglMeters,
              sample.terrainElevationM,
              threatSpeedMps,
              aspectDeg,
            );
            if (f > bestFactor) {
              bestFactor = f;
            }
          }
          notchFactor = bestFactor;
        }

        currentMetrics.push({
          timeSec: sample.timeSec,
          slantRangeM,
          rangeRatio,
          aglMeters,
          insideKeepOut,
          isRemoteCued,
          cueingSensorIds,
          notchFactor,
          ambushPopup,
        });
      } else if (currentMetrics.length > 0) {
        const first = currentMetrics[0];
        const last = currentMetrics[currentMetrics.length - 1];
        if (first && last) {
          windows.push({
            batteryIndex: bIdx,
            startTimeSec: first.timeSec,
            endTimeSec: last.timeSec,
            samples: currentMetrics,
          });
        }
        currentMetrics = [];
      }
    }

    if (currentMetrics.length > 0) {
      const first = currentMetrics[0];
      const last = currentMetrics[currentMetrics.length - 1];
      if (first && last) {
        windows.push({
          batteryIndex: bIdx,
          startTimeSec: first.timeSec,
          endTimeSec: last.timeSec,
          samples: currentMetrics,
        });
      }
    }
  }

  // Sort chronologically by window start time so outer-tier SAMs engage before inner layers.
  windows.sort((a, b) => a.startTimeSec - b.startTimeSec);
  return windows;
}

function reserveChannel(
  channelFreeTimes: number[],
  launchTime: number,
  releaseTime: number,
): number {
  let chosen = -1;
  let earliestFree = Number.POSITIVE_INFINITY;
  for (let i = 0; i < channelFreeTimes.length; i++) {
    const freeAt = channelFreeTimes[i] ?? Number.POSITIVE_INFINITY;
    if (freeAt <= launchTime && freeAt < earliestFree) {
      earliestFree = freeAt;
      chosen = i;
    }
  }
  if (chosen >= 0) {
    channelFreeTimes[chosen] = releaseTime;
  }
  return chosen;
}

function allocateAxisCounts(total: number, weights: readonly number[]): number[] {
  const n = weights.length;
  if (n === 0 || total <= 0) {
    return new Array<number>(n).fill(0);
  }
  if (n === 1) {
    return [total];
  }
  const sumW = weights.reduce((acc, w) => acc + Math.max(0.01, w), 0);
  const raw = weights.map((w) => (total * Math.max(0.01, w)) / sumW);
  const counts = raw.map((v) => Math.floor(v));
  let assigned = counts.reduce((a, b) => a + b, 0);

  if (total >= n) {
    for (let i = 0; i < n; i++) {
      if ((counts[i] ?? 0) === 0) {
        counts[i] = 1;
        assigned += 1;
      }
    }
    while (assigned > total) {
      let maxIdx = 0;
      for (let i = 1; i < n; i++) {
        if ((counts[i] ?? 0) > (counts[maxIdx] ?? 0)) maxIdx = i;
      }
      counts[maxIdx] = Math.max(1, (counts[maxIdx] ?? 1) - 1);
      assigned -= 1;
    }
  }

  const remainders = raw
    .map((v, i) => ({ i, rem: v - Math.floor(v) }))
    .sort((a, b) => b.rem - a.rem || a.i - b.i);
  let rIdx = 0;
  while (assigned < total && rIdx < remainders.length) {
    const targetIdx = remainders[rIdx]!.i;
    counts[targetIdx] = (counts[targetIdx] ?? 0) + 1;
    assigned += 1;
    rIdx += 1;
  }
  return counts;
}

/**
 * Pure seeded Monte Carlo engagement simulator.
 * Reuses terrain-evaluated route LOS segments (`analyzeAttackPath`) across 1–4 synchronized
 * attack axes against a shared SAM battery pool, then simulates N stochastic trials with Pd/Pk
 * degradation, reaction jitter, firing doctrines (1-Shot / SLS / SSL), raid saturation, decoys,
 * magazine depletion, keep-out, SEAD ARMs, EMCON Ambush, and IACCS C2 datalink survivability.
 *
 * Returns `null` if cancelled via `options.shouldCancel`.
 */
export function runMonteCarloSimulation(
  waypoints: readonly GeoPoint[],
  radars: readonly RadarSite[],
  target: TargetProfile,
  threat: ThreatProfile,
  defendedTarget: DefendedTarget | null,
  config: MonteCarloConfig,
  sampleElevation: ElevationSampler,
  options?: MonteCarloRunOptions,
): MonteCarloResult | null {
  const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const shouldCancel = options?.shouldCancel;
  const networkedIaccs = config.networkedIaccs ?? false;
  const atmosphere = options?.atmosphere ?? 'standard';
  const atm = getAtmosphereParams(atmosphere);
  const standoffJammer = options?.standoffJammer ?? null;
  const selfProtectionJamming = options?.selfProtectionJamming ?? false;
  const threatSpeedMps = Math.max(1, (threat.speedKmh * 1000) / 3600);

  const trials = Math.max(1, Math.min(2000, Math.floor(config.trials)));
  const raidSize = Math.max(1, Math.min(24, Math.floor(config.raidSize)));
  const decoyCount = Math.max(0, Math.min(12, Math.floor(config.decoyCount)));
  const seadArmCount = Math.max(0, Math.min(6, Math.floor(config.seadArmCount ?? 0)));
  const totWindowSec = Math.max(0, Math.min(60, config.totWindowSec ?? 10));
  const staggerSec = Math.max(1, config.staggerIntervalSec);
  const missionKillThreshold = Math.max(1, defendedTarget?.leakersToNeutralize ?? 1);

  const keepOutMode = resolveKeepOutMode(config.keepOutMode, config.enforceKeepOut);
  const effectiveKeepOutKm = resolveEffectiveKeepOutKm(defendedTarget, threat, keepOutMode);
  const keepOutM = effectiveKeepOutKm * 1000;

  const baseC2Connectivity = evaluateIaccsConnectivity(radars);

  const pathAnalysis =
    options?.precomputedPath ??
    analyzeAttackPath(waypoints, radars, target, threat, sampleElevation, {
      sampleCount: 300,
      networkedIaccs,
      engagementMode: 'fast_screening',
      defendedTarget,
      effectiveKeepOutKm,
      atmosphere,
      standoffJammer,
      selfProtectionJamming,
      apogeeOverrideMeters: options?.apogeeOverrideMeters,
      shouldCancel,
    });
  if (!pathAnalysis) {
    return null;
  }

  const batteries: ActiveSamBattery[] = [];
  for (const radar of radars) {
    if (!radar.enabled) continue;
    const preset = RADAR_PRESETS[radar.presetId];
    if (
      preset.category === 'airborne' ||
      preset.category === 'ewr' ||
      preset.category === 'c2' ||
      radar.missileSpeedMps <= 0 ||
      radar.basePk <= 0 ||
      radar.magazineSize <= 0 ||
      radar.maxChannels <= 0
    ) {
      continue;
    }
    const groundElevM = sampleElevation(radar.position);
    const antennaAltMsl = radarAltitudeMsl(radar, groundElevM);
    const effectiveRangeM =
      computePeakEffectiveRangeKm(radar, target.rcsM2, threat, atmosphere) * 1000;
    const engagementRangeKm =
      radar.engagementRangeKm > 0 ? radar.engagementRangeKm : radar.refRangeKm;
    const engagementRangeM = engagementRangeKm * 1000;
    if (effectiveRangeM <= 0 || engagementRangeM <= 0) continue;
    if (radar.mountReference === 'msl' && antennaAltMsl <= groundElevM) continue;

    batteries.push({
      radar,
      effectiveRangeM,
      engagementRangeM,
      groundElevM,
      antennaAltMsl,
    });
  }

  // Prepare 1..4 synchronized attack axes sharing the same SAM battery pool
  const rawAxisDefs: {
    readonly axisId: string;
    readonly label: string;
    readonly waypoints: readonly GeoPoint[];
    readonly weight: number;
    readonly precomputed?: PathAnalysisResult;
  }[] = [
    {
      axisId: 'axis-1',
      label: 'Axis 1',
      waypoints,
      weight: 1,
      precomputed: pathAnalysis,
    },
  ];
  const validSecondary = (options?.secondaryAxes ?? []).filter((a) => a.waypoints.length >= 2);
  for (let i = 0; i < Math.min(3, validSecondary.length); i++) {
    const ax = validSecondary[i]!;
    rawAxisDefs.push({
      axisId: ax.id,
      label: ax.label,
      waypoints: ax.waypoints,
      weight: ax.weaponSharePct && ax.weaponSharePct > 0 ? ax.weaponSharePct : 1,
    });
  }

  const intermediatePlans: {
    readonly axisId: string;
    readonly label: string;
    readonly waypoints: readonly GeoPoint[];
    readonly weight: number;
    readonly path: PathAnalysisResult;
    readonly kin: ReturnType<typeof precomputeRouteKinematics>;
    readonly lockWindows: readonly BatteryLockWindow[];
  }[] = [];

  for (const def of rawAxisDefs) {
    const axPath =
      def.precomputed ??
      analyzeAttackPath(def.waypoints, radars, target, threat, sampleElevation, {
        sampleCount: 220,
        networkedIaccs,
        engagementMode: 'fast_screening',
        defendedTarget,
        effectiveKeepOutKm,
        atmosphere,
        standoffJammer,
        selfProtectionJamming,
        apogeeOverrideMeters: options?.apogeeOverrideMeters,
        shouldCancel,
      });
    if (!axPath) {
      return null;
    }
    const axKin = precomputeRouteKinematics(axPath.samples);
    const axWindows = extractBatteryLockWindows(
      axPath.samples,
      batteries,
      radars,
      threatSpeedMps,
      defendedTarget,
      effectiveKeepOutKm,
      networkedIaccs,
      baseC2Connectivity,
    );
    intermediatePlans.push({
      axisId: def.axisId,
      label: def.label,
      waypoints: def.waypoints,
      weight: def.weight,
      path: axPath,
      kin: axKin,
      lockWindows: axWindows,
    });
  }

  const maxAxisDurationSec = Math.max(...intermediatePlans.map((p) => p.path.totalDurationSec));
  const axisPlans: readonly PreparedAxisPlan[] = intermediatePlans.map((p) => ({
    axisId: p.axisId,
    label: p.label,
    waypoints: p.waypoints,
    weaponShareWeight: p.weight,
    path: p.path,
    kin: p.kin,
    lockWindows: p.lockWindows,
    totLaunchDelaySec: Math.max(0, maxAxisDurationSec - p.path.totalDurationSec),
  }));

  const isMultiAxis = axisPlans.length > 1;
  const axisRealCounts = allocateAxisCounts(
    raidSize,
    axisPlans.map((p) => p.weaponShareWeight),
  );
  const axisDecoyCounts = allocateAxisCounts(
    decoyCount,
    axisPlans.map((p) => p.weaponShareWeight),
  );

  // Measure mean EW range degradation (%) across active SAM batteries along Axis 1
  const midSample =
    pathAnalysis.samples[Math.floor(pathAnalysis.samples.length / 2)] ?? pathAnalysis.samples[0];
  let ewDegradationAccum = 0;
  for (const b of batteries) {
    const jamProfile = evaluateJammerOnRadar(
      b.radar,
      b.antennaAltMsl,
      standoffJammer,
      sampleElevation,
      atm.effectiveEarthRadiusM,
    );
    const brgToRoute = midSample ? initialBearingDeg(b.radar.position, midSample.position) : 0;
    const ewFactor =
      jammerRangeFactorForAzimuth(jamProfile, brgToRoute) *
      computeSpjRangeFactor(threat, b.radar.radarBand, selfProtectionJamming);
    ewDegradationAccum += (1 - ewFactor) * 100;
  }
  const ewBurnThroughDegradationPct =
    batteries.length > 0 ? Number((ewDegradationAccum / batteries.length).toFixed(1)) : 0;

  const externalSensorIdsAll = radars
    .filter((r) => {
      if (!r.enabled) return false;
      const cat = RADAR_PRESETS[r.presetId].category;
      return cat === 'ewr' || cat === 'airborne';
    })
    .map((r) => r.id);

  // Admit enabled `iaccs_c2` nodes to SEAD pool ONLY when networkedIaccs ON & <= 260 km of target/corridor
  const c2SeadMaxM = C2_SEAD_MAX_PROXIMITY_KM * 1000;
  const seadEligibleC2Nodes: readonly RadarSite[] =
    networkedIaccs && baseC2Connectivity.explicitC2Mode
      ? radars.filter((r) => {
          if (!r.enabled || !isC2Node(r)) return false;
          if (defendedTarget && haversineDistanceMeters(r.position, defendedTarget.position) <= c2SeadMaxM) {
            return true;
          }
          for (const plan of axisPlans) {
            const step = Math.max(1, Math.floor(plan.path.samples.length / 20));
            for (let s = 0; s < plan.path.samples.length; s += step) {
              const smp = plan.path.samples[s];
              if (smp && haversineDistanceMeters(r.position, smp.position) <= c2SeadMaxM) {
                return true;
              }
            }
          }
          return false;
        })
      : [];

  // Precompute lightweight SEAD ARM corridor & TOT synchronization when seadArmCount > 0
  const armThreat = THREAT_PRESETS.sead_arm;
  const armSpeedMps = Math.max(1, (armThreat.speedKmh * 1000) / 3600);
  let armLockWindows: readonly BatteryLockWindow[] = [];
  let armFlightToSamSec = 30;
  let mainFirstEngageTimeSec = Number.POSITIVE_INFINITY;
  for (const plan of axisPlans) {
    if (plan.lockWindows.length > 0) {
      const firstT = (plan.lockWindows[0]?.startTimeSec ?? 0) + plan.totLaunchDelaySec;
      if (firstT < mainFirstEngageTimeSec) mainFirstEngageTimeSec = firstT;
    }
  }
  if (!Number.isFinite(mainFirstEngageTimeSec)) {
    mainFirstEngageTimeSec = maxAxisDurationSec * 0.55;
  }

  // Priority order of ground SAM batteries along the corridor (longest range first)
  const samCorridorPriority: number[] = batteries
    .map((b, idx) => ({ idx, eng: b.radar.engagementRangeKm }))
    .sort((a, b) => b.eng - a.eng)
    .map((x) => x.idx);

  // Earliest pop-up time per battery under EMCON Ambush (outside 65% under linked IACCS+EWR, battery is RF-silent)
  const batteryGoLiveTimeSec: number[] = batteries.map((b, idx) => {
    const canBeExternallyCued =
      networkedIaccs &&
      externalSensorIdsAll.length > 0 &&
      canSamReceiveRemoteCue(baseC2Connectivity, b.radar.id, externalSensorIdsAll);
    if (b.radar.emconMode === 'ambush' && canBeExternallyCued) {
      let earliest = Number.POSITIVE_INFINITY;
      for (const plan of axisPlans) {
        const firstWin = plan.lockWindows.find((w) => w.batteryIndex === idx);
        if (firstWin) {
          const absT = firstWin.startTimeSec + plan.totLaunchDelaySec;
          if (absT < earliest) earliest = absT;
        }
      }
      return earliest;
    }
    return Number.NEGATIVE_INFINITY;
  });

  if (seadArmCount > 0 && (batteries.length > 0 || seadEligibleC2Nodes.length > 0) && waypoints.length >= 2) {
    const armTarget: TargetProfile = {
      altitudeMeters: armThreat.defaultAltitudeMeters,
      altitudeReference: armThreat.defaultAltitudeReference,
      rcsM2: armThreat.defaultRcsM2,
      rcsPresetId: armThreat.defaultRcsPresetId,
    };
    const armPath = analyzeAttackPath(waypoints, radars, armTarget, armThreat, sampleElevation, {
      sampleCount: 140,
      networkedIaccs,
      engagementMode: 'fast_screening',
      atmosphere,
      standoffJammer,
      shouldCancel,
    });
    if (!armPath) {
      return null;
    }
    armLockWindows = extractBatteryLockWindows(
      armPath.samples,
      batteries,
      radars,
      armSpeedMps,
      null,
      0,
      false,
    );
    let bestArmDist = Number.POSITIVE_INFINITY;
    let bestArmTime = armPath.totalDurationSec * 0.85;
    const primarySam = batteries[samCorridorPriority[0] ?? 0];
    const primaryAnchorPos = primarySam?.radar.position ?? seadEligibleC2Nodes[0]?.position;
    if (primaryAnchorPos) {
      for (const s of armPath.samples) {
        const d = haversineDistanceMeters(s.position, primaryAnchorPos);
        if (d < bestArmDist) {
          bestArmDist = d;
          bestArmTime = s.timeSec;
        }
      }
    }
    armFlightToSamSec = Math.max(5, bestArmTime);
  }

  const flyoutDtSec = isBallisticThreat(threat) ? 0.25 : 1.0;
  // Cache exact 3D ENU flyout/Pitbull geometry per (axis, battery, 1s launch bucket, remote flag)
  const flyoutCache = new Map<string, FlyoutSimulationResult>();
  const getCachedFlyout = (
    axisIdx: number,
    batteryIdx: number,
    launchRelSec: number,
    isRemote: boolean,
  ): FlyoutSimulationResult => {
    const bucket = Math.max(0, Math.round(launchRelSec));
    const key = `${axisIdx}:${batteryIdx}:${bucket}:${isRemote ? 1 : 0}`;
    const existing = flyoutCache.get(key);
    if (existing) {
      return existing;
    }
    const battery = batteries[batteryIdx]!;
    const plan = axisPlans[axisIdx]!;
    const result = simulateInterceptorFlyout({
      interceptorId: key,
      battery: battery.radar,
      batteryGroundElevM: battery.groundElevM,
      launchTimeSec: launchRelSec,
      engagedViaDatalink: isRemote,
      cueingSensorLabel: isRemote ? 'IACCS' : null,
      networkedIaccs,
      threat,
      kin: plan.kin,
      sampleElevation,
      atmosphere,
      dtSec: flyoutDtSec,
      recordTrack: false,
    });
    flyoutCache.set(key, result);
    return result;
  };

  const isFlyoutInsideKeepOut = (res: FlyoutSimulationResult): boolean => {
    if (keepOutM <= 0 || !defendedTarget || !res.interceptPosition) {
      return false;
    }
    return haversineDistanceMeters(res.interceptPosition, defendedTarget.position) <= keepOutM;
  };

  const rng = createMulberry32(config.seed);

  const batteryRealKills = new Int32Array(batteries.length);
  const batteryInterceptorsFired = new Int32Array(batteries.length);
  const axisTrialLeakerCounts = new Int32Array(axisPlans.length);
  const axisTotalLeakers = new Int32Array(axisPlans.length);

  let trialsWithLeaker = 0;
  let missionKillTrials = 0;
  let totalRealLeakers = 0;
  let totalRealKills = 0;
  let remoteCuedKills = 0;
  let totalInterceptorsFired = 0;
  let totalDefenseCostUsdK = 0;
  let totalOffenseCostUsdK = 0;
  let totalRadarsSuppressed = 0;
  let c2DegradedTrials = 0;
  const recordTrials = options?.includeTrialRecords !== false;
  const trialRecords: MonteCarloTrialRecord[] | undefined = recordTrials ? [] : undefined;

  const failureCounts: Record<FailureReasonKey, number> = {
    terrain_remask: 0,
    low_pk_miss: 0,
    channel_saturation: 0,
    magazine_exhausted: 0,
    inside_keepout: 0,
  };

  const progressInterval = Math.max(25, Math.floor(trials / 10));

  for (let trialIdx = 0; trialIdx < trials; trialIdx++) {
    if (shouldCancel && trialIdx % 25 === 0 && shouldCancel()) {
      return null;
    }
    if (options?.onProgress && trialIdx > 0 && trialIdx % progressInterval === 0) {
      options.onProgress(trialIdx, trials);
    }

    const entities: RaidEntity[] = [];
    for (let axIdx = 0; axIdx < axisPlans.length; axIdx++) {
      const plan = axisPlans[axIdx]!;
      const nReal = axisRealCounts[axIdx] ?? 0;
      const nDecoy = axisDecoyCounts[axIdx] ?? 0;
      const flags: boolean[] = [];
      for (let i = 0; i < nReal; i++) flags.push(false);
      for (let i = 0; i < nDecoy; i++) flags.push(true);

      for (let i = flags.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = flags[i]!;
        flags[i] = flags[j]!;
        flags[j] = tmp;
      }

      for (let k = 0; k < flags.length; k++) {
        const jitter =
          config.arrivalMode === 'simultaneous_salvo'
            ? rng() * (isMultiAxis ? Math.max(1.0, totWindowSec) : 1.0)
            : k * staggerSec + (rng() - 0.5) * 0.4;
        const offsetSec = Math.max(0, plan.totLaunchDelaySec + jitter);
        entities.push({
          axisIndex: axIdx,
          isDecoy: flags[k] ?? false,
          offsetSec,
          sortArrivalSec: offsetSec + plan.path.totalDurationSec,
        });
      }
    }
    entities.sort((a, b) =>
      isMultiAxis ? a.sortArrivalSec - b.sortArrivalSec : a.offsetSec - b.offsetSec,
    );

    const remainingAmmo = batteries.map((b) => b.radar.magazineSize);
    const channelBusyUntil: number[][] = batteries.map((b) =>
      Array.from({ length: b.radar.maxChannels }, () => Number.NEGATIVE_INFINITY),
    );
    const suppressedUntilSec: number[] = batteries.map(() => Number.NEGATIVE_INFINITY);
    const trialSuppressedMask = new Uint8Array(batteries.length);
    const suppressedC2Ids = new Set<string>();
    let trialC2Connectivity = baseC2Connectivity;
    let trialC2Degraded = false;
    const trialAxisLeaked = new Uint8Array(axisPlans.length);

    let trialRealLeakers = 0;
    let trialRealKilled = 0;
    let trialInterceptorsFired = 0;
    let trialDefenseCost = 0;

    // ── Phase 1: TOT-Synchronized SEAD ARM Escort Wave (arriving 10–35 s ahead of main raid) ──
    if (seadArmCount > 0 && (batteries.length > 0 || seadEligibleC2Nodes.length > 0)) {
      for (let armIdx = 0; armIdx < seadArmCount; armIdx++) {
        const leadSec =
          seadArmCount === 1 ? 20 : 35 - (armIdx * 25) / (seadArmCount - 1);
        const armImpactAbsTime = mainFirstEngageTimeSec - leadSec;
        const armLaunchOffset = armImpactAbsTime - armFlightToSamSec;

        let targetC2Id: string | null = null;
        for (const c2Node of seadEligibleC2Nodes) {
          if (!suppressedC2Ids.has(c2Node.id)) {
            targetC2Id = c2Node.id;
            break;
          }
        }

        let targetBatIdx = -1;
        if (targetC2Id === null) {
          for (const candIdx of samCorridorPriority) {
            if ((suppressedUntilSec[candIdx] ?? 0) >= armImpactAbsTime) continue;
            if ((batteryGoLiveTimeSec[candIdx] ?? Number.NEGATIVE_INFINITY) > armImpactAbsTime) {
              continue;
            }
            targetBatIdx = candIdx;
            break;
          }
        }
        if (targetC2Id === null && targetBatIdx < 0) {
          continue;
        }

        let armIntercepted = false;
        for (const aWin of armLockWindows) {
          const bIdx = aWin.batteryIndex;
          const b = batteries[bIdx];
          const chs = channelBusyUntil[bIdx];
          if (!b || !chs) continue;
          if ((suppressedUntilSec[bIdx] ?? 0) >= armImpactAbsTime) continue;
          if ((batteryGoLiveTimeSec[bIdx] ?? Number.NEGATIVE_INFINITY) > armImpactAbsTime) continue;

          const firstM = aWin.samples[0];
          if (!firstM) continue;
          const reqLaunchRel = aWin.startTimeSec + Math.max(3.0, b.radar.reactionTimeSec * 0.75);
          const launchS = findSampleAtOrAfterTime(aWin.samples, reqLaunchRel);
          if (!launchS) continue;
          const flySec = launchS.slantRangeM / Math.max(300, b.radar.missileSpeedMps);
          if (launchS.timeSec + flySec > aWin.endTimeSec) continue;

          const ammoLeft = remainingAmmo[bIdx] ?? 0;
          if (ammoLeft <= 0) continue;

          const absLaunch = launchS.timeSec + armLaunchOffset;
          const absRelease = absLaunch + flySec + CHANNEL_RESET_BUFFER_SEC;
          const slot = reserveChannel(chs, absLaunch, absRelease);
          if (slot < 0) continue;

          const rounds = config.doctrine === 'shoot_shoot_look' && ammoLeft >= 2 ? 2 : 1;
          remainingAmmo[bIdx] = ammoLeft - rounds;
          batteryInterceptorsFired[bIdx] = (batteryInterceptorsFired[bIdx] ?? 0) + rounds;
          trialInterceptorsFired += rounds;
          totalInterceptorsFired += rounds;
          trialDefenseCost += rounds * b.radar.interceptorCostUsdK;

          const armPk = computeDynamicPk(
            b.radar.basePk,
            launchS.rangeRatio,
            launchS.aglMeters,
            armSpeedMps,
            launchS.isRemoteCued,
            armThreat.maxManeuverG,
            -1.0,
            b.radar.radarBand,
            atmosphere,
          );
          if (rounds === 2) {
            if (rng() >= b.radar.commonModeFailureRate) {
              armIntercepted = rng() < armPk || rng() < armPk;
            }
          } else {
            armIntercepted = rng() < armPk;
          }
          if (armIntercepted) {
            break;
          }
        }

        if (!armIntercepted) {
          if (targetC2Id !== null) {
            if (rng() < BASE_SEAD_ARM_PK) {
              suppressedC2Ids.add(targetC2Id);
              trialC2Connectivity = evaluateIaccsConnectivity(radars, suppressedC2Ids);
              for (const b of batteries) {
                const hadComp = (baseC2Connectivity.radarToComponents.get(b.radar.id)?.size ?? 0) > 0;
                const stillHasComp =
                  (trialC2Connectivity.radarToComponents.get(b.radar.id)?.size ?? 0) > 0;
                if (hadComp && !stillHasComp) {
                  trialC2Degraded = true;
                }
              }
            }
          } else if (targetBatIdx >= 0) {
            const victim = batteries[targetBatIdx]!;
            if (victim.radar.emconMode === 'ambush') {
              suppressedUntilSec[targetBatIdx] = Math.max(
                suppressedUntilSec[targetBatIdx] ?? Number.NEGATIVE_INFINITY,
                armImpactAbsTime + EMCON_BLINK_DURATION_SEC,
              );
              const blinkChs = channelBusyUntil[targetBatIdx];
              if (
                blinkChs &&
                (victim.radar.guidanceType === 'tvm' || victim.radar.guidanceType === 'sarh')
              ) {
                for (let c = 0; c < blinkChs.length; c++) {
                  blinkChs[c] = Math.max(
                    blinkChs[c] ?? 0,
                    armImpactAbsTime + EMCON_BLINK_DURATION_SEC,
                  );
                }
              }
              if (rng() < BASE_SEAD_ARM_PK * EMCON_BLINK_ARM_PK_MOD) {
                suppressedUntilSec[targetBatIdx] = Number.POSITIVE_INFINITY;
                trialSuppressedMask[targetBatIdx] = 1;
              }
            } else {
              if (rng() < BASE_SEAD_ARM_PK) {
                suppressedUntilSec[targetBatIdx] = Number.POSITIVE_INFINITY;
                trialSuppressedMask[targetBatIdx] = 1;
              }
            }
          }
        }
      }
    }

    for (const entity of entities) {
      const plan = axisPlans[entity.axisIndex]!;
      let killed = false;
      let sawInsideKeepOut = false;
      let sawMagazineExhausted = false;
      let sawChannelSaturation = false;
      let sawLowPkMiss = false;

      // Pure WTA magazine conservation: if a live C-UAS dome covers this drone corridor, LR-SAMs hold fire
      const liveCuasRadars: RadarSite[] = [];
      if (threat.id === 'owa_drone') {
        for (let bi = 0; bi < batteries.length; bi++) {
          const b = batteries[bi];
          if (
            b &&
            isCuasSoftKillBattery(b.radar) &&
            (remainingAmmo[bi] ?? 0) > 0 &&
            (suppressedUntilSec[bi] ?? Number.NEGATIVE_INFINITY) <= entity.sortArrivalSec
          ) {
            liveCuasRadars.push(b.radar);
          }
        }
      }
      const axisHasLiveCuas =
        liveCuasRadars.length > 0 &&
        hasActiveCuasCoverageForRoute(liveCuasRadars, plan.path.samples, threat);

      for (const win of plan.lockWindows) {
        const battery = batteries[win.batteryIndex];
        const channels = channelBusyUntil[win.batteryIndex];
        if (!battery || !channels) continue;
        if (shouldLongRangeSamHoldFireForCuas(battery.radar, threat, axisHasLiveCuas)) {
          continue;
        }

        const firstMetric = win.samples[0];
        if (!firstMetric) continue;

        if (
          firstMetric.isRemoteCued &&
          trialC2Connectivity.explicitC2Mode &&
          !canSamReceiveRemoteCue(
            trialC2Connectivity,
            battery.radar.id,
            firstMetric.cueingSensorIds,
          )
        ) {
          continue;
        }

        // Scan-by-scan Pd (4.0 s revisit) with 2-of-3 firm track initiation across the lock window.
        let firmTrackRelTime: number | null = null;
        const scanHits: boolean[] = [];
        for (let scanT = win.startTimeSec; scanT <= win.endTimeSec; scanT += SCAN_REVISIT_SEC) {
          const scanMetric = findNearestSampleAtTime(win.samples, scanT) ?? firstMetric;
          const baseScanPd = scanMetric.isRemoteCued
            ? 0.96
            : computeScanPd(scanMetric.rangeRatio);
          const scanPd = baseScanPd * scanMetric.notchFactor;
          scanHits.push(rng() < scanPd);
          if (scanHits.length > 3) {
            scanHits.shift();
          }
          const hitCount = (scanHits[0] ? 1 : 0) + (scanHits[1] ? 1 : 0) + (scanHits[2] ? 1 : 0);
          if (hitCount >= 2 || (win.endTimeSec - win.startTimeSec < SCAN_REVISIT_SEC && hitCount >= 1)) {
            firmTrackRelTime = scanT;
            break;
          }
        }
        if (firmTrackRelTime === null) {
          continue;
        }

        // Reaction-time jitter (+/- 1.5 s) + IACCS cooperative handoff (+2.0 s) + EMCON Ambush pop-up (+3.0 s).
        const reactionJitter = (rng() * 2 - 1) * REACTION_JITTER_HALF_SEC;
        const handoffLatency = firstMetric.isRemoteCued ? IACCS_HANDOFF_LATENCY_SEC : 0;
        const emconWarmup = firstMetric.ambushPopup ? EMCON_WARMUP_SEC : 0;
        const effectiveWaitSec = Math.max(
          2.0,
          battery.radar.reactionTimeSec -
            SCAN_REVISIT_SEC +
            handoffLatency +
            emconWarmup +
            reactionJitter,
        );
        const launchRelTarget = firmTrackRelTime + effectiveWaitSec;

        const launchSample = findSampleAtOrAfterTime(win.samples, launchRelTarget);
        if (!launchSample) {
          continue;
        }

        const absLaunch = launchSample.timeSec + entity.offsetSec;
        if (absLaunch < (suppressedUntilSec[win.batteryIndex] ?? Number.NEGATIVE_INFINITY)) {
          // Radar destroyed or currently blinking off from SEAD ARM attack
          continue;
        }

        const isRemoteShot = launchSample.isRemoteCued;
        const flyout1 = getCachedFlyout(
          entity.axisIndex,
          win.batteryIndex,
          launchSample.timeSec,
          isRemoteShot,
        );
        if (flyout1.flight.outcome !== 'hit') {
          // Interceptor went ballistic (TVM lost lock) or missed kinematically
          continue;
        }

        if (isFlyoutInsideKeepOut(flyout1)) {
          sawInsideKeepOut = true;
          continue;
        }

        const ammoNow = remainingAmmo[win.batteryIndex] ?? 0;
        if (ammoNow <= 0) {
          sawMagazineExhausted = true;
          continue;
        }

        // Active ARH missiles release the ground fire-control channel early at Pitbull handover!
        const absChannelRelease = flyout1.channelReleaseTimeSec + entity.offsetSec + CHANNEL_RESET_BUFFER_SEC;
        const chIdx = reserveChannel(channels, absLaunch, absChannelRelease);
        if (chIdx < 0) {
          sawChannelSaturation = true;
          continue;
        }

        const pk = flyout1.flight.terminalPk;
        const cmfRate = battery.radar.commonModeFailureRate;
        let roundsFired = 0;
        let hit = false;

        if (config.doctrine === 'shoot_shoot_look') {
          if (ammoNow >= 2) {
            roundsFired = 2;
            remainingAmmo[win.batteryIndex] = ammoNow - 2;
            // Shared common-mode failure roll caps correlated salvo immunity realistically.
            const commonModeFailed = rng() < cmfRate;
            if (!commonModeFailed) {
              const shot1 = rng() < pk;
              const shot2 = rng() < pk;
              hit = shot1 || shot2;
            }
          } else {
            roundsFired = 1;
            remainingAmmo[win.batteryIndex] = ammoNow - 1;
            hit = rng() < pk;
          }
        } else if (config.doctrine === 'shoot_look_shoot') {
          roundsFired = 1;
          remainingAmmo[win.batteryIndex] = ammoNow - 1;
          hit = rng() < pk;

          // Imperfect BDA (8% mis-assessment error) after 2.5 s BDA delay
          const perceivedKill = hit ? rng() >= BDA_ERROR_RATE : rng() < BDA_ERROR_RATE;

          if (!perceivedKill && (remainingAmmo[win.batteryIndex] ?? 0) >= 1) {
            const secondLaunchRel = flyout1.flight.endTimeSec + BDA_DELAY_SEC;
            const secondLaunchSample = findSampleAtOrAfterTime(win.samples, secondLaunchRel);
            if (secondLaunchSample) {
              const flyout2 = getCachedFlyout(
                entity.axisIndex,
                win.batteryIndex,
                secondLaunchSample.timeSec,
                secondLaunchSample.isRemoteCued,
              );
              if (flyout2.flight.outcome === 'hit') {
                if (!isFlyoutInsideKeepOut(flyout2)) {
                  remainingAmmo[win.batteryIndex] = (remainingAmmo[win.batteryIndex] ?? 1) - 1;
                  roundsFired += 1;
                  channels[chIdx] =
                    flyout2.channelReleaseTimeSec + entity.offsetSec + CHANNEL_RESET_BUFFER_SEC;
                  if (!hit) {
                    hit = rng() < flyout2.flight.terminalPk;
                  }
                } else {
                  sawInsideKeepOut = true;
                }
              }
            }
          }
        } else {
          roundsFired = 1;
          remainingAmmo[win.batteryIndex] = ammoNow - 1;
          hit = rng() < pk;
        }

        batteryInterceptorsFired[win.batteryIndex] =
          (batteryInterceptorsFired[win.batteryIndex] ?? 0) + roundsFired;
        trialInterceptorsFired += roundsFired;
        totalInterceptorsFired += roundsFired;
        trialDefenseCost += roundsFired * battery.radar.interceptorCostUsdK;

        if (hit) {
          killed = true;
          if (!entity.isDecoy) {
            batteryRealKills[win.batteryIndex] =
              (batteryRealKills[win.batteryIndex] ?? 0) + 1;
            trialRealKilled += 1;
            totalRealKills += 1;
            if (isRemoteShot) {
              remoteCuedKills += 1;
            }
          }
          break;
        } else {
          sawLowPkMiss = true;
        }
      }

      if (!killed && !entity.isDecoy) {
        trialRealLeakers += 1;
        totalRealLeakers += 1;
        trialAxisLeaked[entity.axisIndex] = 1;
        axisTotalLeakers[entity.axisIndex] = (axisTotalLeakers[entity.axisIndex] ?? 0) + 1;

        if (sawInsideKeepOut) {
          failureCounts.inside_keepout += 1;
        } else if (sawMagazineExhausted) {
          failureCounts.magazine_exhausted += 1;
        } else if (sawChannelSaturation) {
          failureCounts.channel_saturation += 1;
        } else if (sawLowPkMiss) {
          failureCounts.low_pk_miss += 1;
        } else {
          failureCounts.terrain_remask += 1;
        }
      }
    }

    if (trialRealLeakers > 0) {
      trialsWithLeaker += 1;
    }
    if (trialRealLeakers >= missionKillThreshold) {
      missionKillTrials += 1;
    }
    if (trialC2Degraded) {
      c2DegradedTrials += 1;
    }
    for (let axIdx = 0; axIdx < axisPlans.length; axIdx++) {
      if ((trialAxisLeaked[axIdx] ?? 0) > 0) {
        axisTrialLeakerCounts[axIdx] = (axisTrialLeakerCounts[axIdx] ?? 0) + 1;
      }
    }

    let trialSuppressedCount = suppressedC2Ids.size;
    for (let i = 0; i < trialSuppressedMask.length; i++) {
      const s = trialSuppressedMask[i] ?? 0;
      trialSuppressedCount += s;
      totalRadarsSuppressed += s;
    }
    totalRadarsSuppressed += suppressedC2Ids.size;

    if (trialRecords) {
      trialRecords.push({
        trial: trialIdx + 1,
        leakers: trialRealLeakers,
        missionKilled: trialRealLeakers >= missionKillThreshold,
        interceptorsFired: trialInterceptorsFired,
        radarsSuppressed: trialSuppressedCount,
      });
    }

    totalDefenseCostUsdK += trialDefenseCost;
    const trialOffenseCost =
      (threat.isExpendable ? raidSize : trialRealKilled) * threat.unitCostUsdK +
      decoyCount * DECOY_UNIT_COST_USD_K +
      seadArmCount * armThreat.unitCostUsdK;
    totalOffenseCostUsdK += trialOffenseCost;
  }

  const axisResults: AxisSimulationSummary[] | undefined = isMultiAxis
    ? axisPlans.map((plan, idx) => ({
        axisId: plan.axisId,
        label: plan.label,
        weaponsAllocated: axisRealCounts[idx] ?? 0,
        penetrationRatePct: Number((((axisTrialLeakerCounts[idx] ?? 0) / trials) * 100).toFixed(1)),
        meanLeakers: Number(((axisTotalLeakers[idx] ?? 0) / trials).toFixed(2)),
      }))
    : undefined;

  const c2DegradedTrialPct = baseC2Connectivity.explicitC2Mode
    ? Number(((c2DegradedTrials / trials) * 100).toFixed(1))
    : undefined;

  const totalRealWeapons = trials * raidSize;
  const penetrationRatePct = Number(((trialsWithLeaker / trials) * 100).toFixed(1));
  const missionKillRatePct = Number(((missionKillTrials / trials) * 100).toFixed(1));
  const weaponLeakerRatePct = Number(((totalRealLeakers / totalRealWeapons) * 100).toFixed(1));

  const killsByBattery: BatteryKillSummary[] = batteries
    .map((b, idx) => {
      const kills = batteryRealKills[idx] ?? 0;
      const fired = batteryInterceptorsFired[idx] ?? 0;
      return {
        radarId: b.radar.id,
        label: b.radar.label,
        presetId: b.radar.presetId,
        category: RADAR_PRESETS[b.radar.presetId].category,
        kills,
        killSharePct: totalRealKills > 0 ? Number(((kills / totalRealKills) * 100).toFixed(1)) : 0,
        meanInterceptorsFired: Number((fired / trials).toFixed(2)),
      };
    })
    .sort((a, b) => b.kills - a.kills || b.meanInterceptorsFired - a.meanInterceptorsFired);

  const failureBreakdown: Record<FailureReasonKey, number> = {
    terrain_remask:
      totalRealLeakers > 0
        ? Number(((failureCounts.terrain_remask / totalRealLeakers) * 100).toFixed(1))
        : 0,
    low_pk_miss:
      totalRealLeakers > 0
        ? Number(((failureCounts.low_pk_miss / totalRealLeakers) * 100).toFixed(1))
        : 0,
    channel_saturation:
      totalRealLeakers > 0
        ? Number(((failureCounts.channel_saturation / totalRealLeakers) * 100).toFixed(1))
        : 0,
    magazine_exhausted:
      totalRealLeakers > 0
        ? Number(((failureCounts.magazine_exhausted / totalRealLeakers) * 100).toFixed(1))
        : 0,
    inside_keepout:
      totalRealLeakers > 0
        ? Number(((failureCounts.inside_keepout / totalRealLeakers) * 100).toFixed(1))
        : 0,
  };

  const meanDefenseCostUsdK = Number((totalDefenseCostUsdK / trials).toFixed(1));
  const meanOffenseCostUsdK = Number((totalOffenseCostUsdK / trials).toFixed(1));
  const costExchangeRatio =
    meanOffenseCostUsdK > 0
      ? Number((meanDefenseCostUsdK / meanOffenseCostUsdK).toFixed(2))
      : null;

  const computeTimeMs = Math.round(
    (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startMs,
  );

  return {
    trials,
    seed: config.seed >>> 0,
    raidSize,
    decoyCount,
    totalRealWeapons,
    trialsWithLeaker,
    penetrationRatePct,
    penetrationCi95: computeWilsonCi95(trialsWithLeaker, trials),
    weaponLeakerRatePct,
    missionKillThreshold,
    missionKillTrials,
    missionKillRatePct,
    missionKillCi95: computeWilsonCi95(missionKillTrials, trials),
    meanLeakersPerTrial: Number((totalRealLeakers / trials).toFixed(2)),
    meanInterceptorsFired: Number((totalInterceptorsFired / trials).toFixed(2)),
    totalKills: totalRealKills,
    killsByBattery,
    failureBreakdown,
    totalFailedRealWeapons: totalRealLeakers,
    meanDefenseCostUsdK,
    meanOffenseCostUsdK,
    costExchangeRatio,
    networkedIaccs,
    remoteCuedKills,
    effectiveKeepOutKm,
    radarsSuppressedMean: Number((totalRadarsSuppressed / trials).toFixed(2)),
    ewBurnThroughDegradationPct,
    ...(axisResults ? { axisResults } : {}),
    ...(c2DegradedTrialPct !== undefined ? { c2DegradedTrialPct } : {}),
    ...(trialRecords ? { trialRecords } : {}),
    computeTimeMs,
  };
}
