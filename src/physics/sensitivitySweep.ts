import type {
  AbComparisonBaseline,
  AbComparisonDelta,
  AtmospherePreset,
  AttackAxis,
  DefendedTarget,
  GeoPoint,
  MonteCarloConfig,
  MonteCarloResult,
  MonteCarloTrialCount,
  RadarSite,
  SensitivitySweepAxis,
  SensitivitySweepConfig,
  SensitivitySweepPoint,
  SensitivitySweepResult,
  StandoffJammer,
  TargetProfile,
  ThreatProfile,
} from '../types';
import { BALLISTIC_APOGEE_SWEEP_KM, isBallisticThreat } from './ballisticProfile';
import { analyzeAttackPath, resolveEffectiveKeepOutKm, resolveKeepOutMode } from './intercept';
import { runMonteCarloSimulation } from './monteCarlo';
import type { ElevationSampler } from './terrarium';

export const DEFAULT_SWEEP_TRIALS_PER_POINT = 50;
export const MIN_SWEEP_TRIALS_PER_POINT = 30;
export const MAX_SWEEP_TRIALS_PER_POINT = 100;

export const DEFAULT_SWEEP_ALTITUDES_M: readonly number[] = [
  50, 100, 250, 500, 1000, 2500, 5000, 8000, 12000,
];

export const DEFAULT_SWEEP_SALVO_SIZES: readonly number[] = [1, 2, 4, 6, 8, 12, 16, 24];

export const DEFAULT_SWEEP_RCS_M2: readonly number[] = [
  0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1.0, 5.0,
];

export interface SensitivitySweepOptions {
  readonly secondaryAxes?: readonly AttackAxis[];
  readonly atmosphere?: AtmospherePreset;
  readonly standoffJammer?: StandoffJammer | null;
  readonly selfProtectionJamming?: boolean;
  readonly shouldCancel?: () => boolean;
  readonly onProgress?: (completedPoints: number, totalPoints: number) => void;
}

export function getSweepAxisValues(
  axis: SensitivitySweepAxis,
  overrideValues?: readonly number[],
  threat?: ThreatProfile,
): readonly number[] {
  if (overrideValues && overrideValues.length > 0) {
    return overrideValues;
  }
  switch (axis) {
    case 'altitude':
      return isBallisticThreat(threat) ? BALLISTIC_APOGEE_SWEEP_KM : DEFAULT_SWEEP_ALTITUDES_M;
    case 'salvo':
      return DEFAULT_SWEEP_SALVO_SIZES;
    case 'rcs':
      return DEFAULT_SWEEP_RCS_M2;
  }
}

export function getSweepAxisLabel(
  axis: SensitivitySweepAxis,
  threat?: ThreatProfile,
): string {
  switch (axis) {
    case 'altitude':
      return isBallisticThreat(threat) ? 'Apogee (km)' : 'Altitude (AGL)';
    case 'salvo':
      return 'Raid Size (Weapons)';
    case 'rcs':
      return 'Radar Cross-Section (m²)';
  }
}

export function formatSweepAxisValue(
  axis: SensitivitySweepAxis,
  value: number,
  threat?: ThreatProfile,
): string {
  switch (axis) {
    case 'altitude':
      if (isBallisticThreat(threat)) {
        return `${value} km`;
      }
      return value >= 1000 ? `${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)} km` : `${value} m`;
    case 'salvo':
      return `${value}w`;
    case 'rcs':
      return value < 0.01 ? `${value.toFixed(3)} m²` : value < 1 ? `${value} m²` : `${value.toFixed(1)} m²`;
  }
}

/**
 * Pure A vs. B delta calculator (`B - A`).
 *
 * Sign convention (verified against `monteCarlo.ts`):
 * - `penetrationDeltaPct`: B - A (`< 0` = defense improvement)
 * - `missionKillDeltaPct`: B - A (`< 0` = defense improvement)
 * - `interceptorsDelta`: B - A (`< 0` = fewer rounds expended = defense improvement)
 * - `suppressedRadarsDelta`: B - A (`< 0` = fewer radars suppressed = defense improvement)
 * - `costExchangeDelta`: B - A where `costExchangeRatio = DefenseCost / OffenseCost`
 *   (`< 0` = cheaper defense per offense dollar = defense improvement; `null` if either A or B is `null`)
 */
export function computeAbComparisonDelta(
  baseline: AbComparisonBaseline,
  current: MonteCarloResult,
): AbComparisonDelta {
  const baseRes = baseline.result;
  const baseRatio = baseRes.costExchangeRatio;
  const curRatio = current.costExchangeRatio;
  const costExchangeDelta =
    baseRatio !== null && curRatio !== null
      ? Number((curRatio - baseRatio).toFixed(2))
      : null;

  return {
    penetrationDeltaPct: Number((current.penetrationRatePct - baseRes.penetrationRatePct).toFixed(1)),
    missionKillDeltaPct: Number((current.missionKillRatePct - baseRes.missionKillRatePct).toFixed(1)),
    interceptorsDelta: Number((current.meanInterceptorsFired - baseRes.meanInterceptorsFired).toFixed(1)),
    suppressedRadarsDelta: Number(
      ((current.radarsSuppressedMean ?? 0) - (baseRes.radarsSuppressedMean ?? 0)).toFixed(2),
    ),
    costExchangeDelta,
    sameSeed: (baseline.seed >>> 0) === (current.seed >>> 0),
  };
}

/**
 * Executes a multi-point parametric sensitivity sweep across `altitude` (forced AGL),
 * `salvo` (raid size), or `rcs`, using Common Random Numbers (exact `baseSimConfig.seed`
 * across all points) to keep knees sharp and jitter minimal even at 50 trials/point.
 */
export function runSensitivitySweep(
  waypoints: readonly GeoPoint[],
  radars: readonly RadarSite[],
  baseTarget: TargetProfile,
  threat: ThreatProfile,
  defendedTarget: DefendedTarget | null,
  baseSimConfig: MonteCarloConfig,
  sweepConfig: SensitivitySweepConfig,
  sampleElevation: ElevationSampler,
  options?: SensitivitySweepOptions,
): SensitivitySweepResult | null {
  if (waypoints.length < 2) {
    return null;
  }

  const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const axis = sweepConfig.axis;
  const ballisticApogeeSweep = axis === 'altitude' && isBallisticThreat(threat);
  const values = getSweepAxisValues(axis, sweepConfig.values, threat);
  const trialsPerPoint = Math.min(
    MAX_SWEEP_TRIALS_PER_POINT,
    Math.max(MIN_SWEEP_TRIALS_PER_POINT, Math.round(sweepConfig.trialsPerPoint)),
  );
  const baseSeed = baseSimConfig.seed >>> 0;
  const atmosphere: AtmospherePreset = options?.atmosphere ?? 'standard';
  const standoffJammer = options?.standoffJammer ?? null;
  const selfProtectionJamming = options?.selfProtectionJamming ?? false;
  const shouldCancel = options?.shouldCancel;
  const networkedIaccs = Boolean(baseSimConfig.networkedIaccs);
  const keepOutMode = resolveKeepOutMode(baseSimConfig.keepOutMode, baseSimConfig.enforceKeepOut);
  const effectiveKeepOutKm = resolveEffectiveKeepOutKm(defendedTarget, threat, keepOutMode);

  // For `salvo` sweeps, route/LOS geometry is 100% invariant across raid sizes — compute once!
  let sharedSalvoPath = undefined;
  if (axis === 'salvo') {
    sharedSalvoPath =
      analyzeAttackPath(waypoints, radars, baseTarget, threat, sampleElevation, {
        sampleCount: 160,
        maxRaySteps: 80,
        networkedIaccs,
        engagementMode: 'fast_screening',
        defendedTarget,
        effectiveKeepOutKm,
        atmosphere,
        standoffJammer,
        selfProtectionJamming,
        shouldCancel,
      }) ?? undefined;
    if (!sharedSalvoPath) {
      return null;
    }
  }

  const points: SensitivitySweepPoint[] = [];

  for (let idx = 0; idx < values.length; idx++) {
    if (shouldCancel?.()) {
      return null;
    }
    const axisValue = values[idx]!;
    const apogeeOverrideMeters = ballisticApogeeSweep ? axisValue * 1000 : undefined;

    // Force `agl` on aerodynamic altitude sweep points so 50–2500 m never spawn underground in Ladakh/Tibet.
    // For ballistic/quasi-ballistic threats, sweep Apogee (km) instead of flattening the arc!
    const pointTarget: TargetProfile =
      axis === 'altitude' && !ballisticApogeeSweep
        ? {
            ...baseTarget,
            altitudeMeters: axisValue,
            altitudeReference: 'agl',
          }
        : axis === 'rcs'
          ? {
              ...baseTarget,
              rcsM2: axisValue,
              rcsPresetId: 'custom',
            }
          : baseTarget;

    // Common Random Numbers (CRN): exact same `baseSeed` on every sweep point.
    const pointSimConfig: MonteCarloConfig = {
      ...baseSimConfig,
      trials: trialsPerPoint as MonteCarloTrialCount,
      seed: baseSeed,
      raidSize: axis === 'salvo' ? Math.max(1, Math.min(24, Math.round(axisValue))) : baseSimConfig.raidSize,
    };

    let precomputedPath = sharedSalvoPath;
    if (!precomputedPath) {
      precomputedPath =
        analyzeAttackPath(waypoints, radars, pointTarget, threat, sampleElevation, {
          sampleCount: 160,
          maxRaySteps: 80,
          networkedIaccs,
          engagementMode: 'fast_screening',
          defendedTarget,
          effectiveKeepOutKm,
          atmosphere,
          standoffJammer,
          selfProtectionJamming,
          apogeeOverrideMeters,
          shouldCancel,
        }) ?? undefined;
      if (!precomputedPath) {
        return null;
      }
    }

    const mc = runMonteCarloSimulation(
      waypoints,
      radars,
      pointTarget,
      threat,
      defendedTarget,
      pointSimConfig,
      sampleElevation,
      {
        precomputedPath,
        secondaryAxes: options?.secondaryAxes,
        atmosphere,
        standoffJammer,
        selfProtectionJamming,
        apogeeOverrideMeters,
        includeTrialRecords: false,
        shouldCancel,
      },
    );

    if (!mc) {
      return null;
    }

    points.push({
      axisValue,
      label: formatSweepAxisValue(axis, axisValue, threat),
      penetrationRatePct: mc.penetrationRatePct,
      penetrationCi95: mc.penetrationCi95,
      missionKillRatePct: mc.missionKillRatePct,
      missionKillCi95: mc.missionKillCi95,
      meanInterceptorsFired: mc.meanInterceptorsFired,
      meanLeakersPerTrial: mc.meanLeakersPerTrial,
      radarsSuppressedMean: mc.radarsSuppressedMean ?? 0,
      costExchangeRatio: mc.costExchangeRatio,
    });

    options?.onProgress?.(idx + 1, values.length);
  }

  // Highlight the first point reaching >= 50% Mission-Kill Risk (or >= 50% Penetration fallback)
  let thresholdKneeIndex: number | null = null;
  for (let i = 0; i < points.length; i++) {
    if ((points[i]?.missionKillRatePct ?? 0) >= 50) {
      thresholdKneeIndex = i;
      break;
    }
  }
  if (thresholdKneeIndex === null) {
    for (let i = 0; i < points.length; i++) {
      if ((points[i]?.penetrationRatePct ?? 0) >= 50) {
        thresholdKneeIndex = i;
        break;
      }
    }
  }

  const thresholdKneeLabel =
    thresholdKneeIndex !== null ? (points[thresholdKneeIndex]?.label ?? null) : null;

  const computeTimeMs = Math.round(
    (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startMs,
  );

  return {
    axis,
    axisLabel: getSweepAxisLabel(axis, threat),
    trialsPerPoint,
    seed: baseSeed,
    points,
    thresholdKneeIndex,
    thresholdKneeLabel,
    computeTimeMs,
  };
}
