import { createRadarFromPreset, RADAR_PRESETS } from '../data/radarPresets';
import type {
  AtmospherePreset,
  DefendedTarget,
  GeoPoint,
  OptimizedSiteCandidate,
  RadarSite,
  SiteOptimizerConfig,
  SiteOptimizerResult,
  StandoffJammer,
  TargetProfile,
  ThreatProfile,
  VulnerabilityRoseResult,
} from '../types';
import { destinationPoint, haversineDistanceMeters } from './radarMath';
import type { ElevationSampler } from './terrarium';
import {
  computeVulnerabilityRose,
  DEFAULT_ROSE_MAX_RAY_STEPS,
  DEFAULT_ROSE_RAY_STEP_M,
  DEFAULT_ROSE_SAMPLES,
  evaluateBearingCorridor,
  ROSE_BEARING_COUNT,
} from './vulnerabilityRose';

export const MIN_LAND_ELEVATION_M = 0.5;
const GRID_RINGS = 6;
const GRID_AZIMUTHS = 36;
const MAX_CANDIDATES_TO_SCORE = 24;
const PRIMARY_MIN_SEPARATION_M = 6000;
const FALLBACK_MIN_SEPARATION_M = 3000;
const COARSE_SAMPLES = 48;
const COARSE_RAY_STEP_M = 3000;
const COARSE_MAX_RAY_STEPS = 48;

export interface SiteOptimizerOptions {
  readonly baselineRose?: VulnerabilityRoseResult | null;
  readonly atmosphere?: AtmospherePreset;
  readonly standoffJammer?: StandoffJammer | null;
  readonly selfProtectionJamming?: boolean;
  readonly shouldCancel?: () => boolean;
  readonly onProgress?: (completed: number, total: number) => void;
}

interface RawRidgeCandidate {
  readonly position: GeoPoint;
  readonly elevationM: number;
  readonly prominenceM: number;
  readonly distanceKm: number;
  readonly bearingDeg: number;
  readonly ridgeScore: number;
}

interface ScoredCandidate {
  readonly raw: RawRidgeCandidate;
  readonly closedCount: number;
  readonly marginalUpgradedCount: number;
  readonly closedBearingsDeg: readonly number[];
}

function compassLabel(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
  return dirs[idx] ?? 'N';
}

function harvestElevatedLandCandidates(
  center: GeoPoint,
  minRadiusKm: number,
  maxRadiusKm: number,
  sampleElevation: ElevationSampler,
): readonly RawRidgeCandidate[] {
  const safeMinKm = Math.max(2, Math.min(minRadiusKm, maxRadiusKm));
  const safeMaxKm = Math.max(safeMinKm + 2, maxRadiusKm);
  const rawPoints: RawRidgeCandidate[] = [];

  for (let rIdx = 0; rIdx < GRID_RINGS; rIdx++) {
    const frac = GRID_RINGS > 1 ? rIdx / (GRID_RINGS - 1) : 0.5;
    const radiusKm = safeMinKm + frac * (safeMaxKm - safeMinKm);
    const radiusM = radiusKm * 1000;

    for (let aIdx = 0; aIdx < GRID_AZIMUTHS; aIdx++) {
      // Stagger alternate rings by 5° for denser ridge sampling across the annulus.
      const bearingDeg = (aIdx * (360 / GRID_AZIMUTHS) + (rIdx % 2 === 1 ? 5 : 0)) % 360;
      const position = destinationPoint(center, bearingDeg, radiusM);
      const elevationM = sampleElevation(position);

      // Strict land-only guardrail: never place radars on ocean/water pixels (<= 0.5 m).
      if (!Number.isFinite(elevationM) || elevationM <= MIN_LAND_ELEVATION_M) {
        continue;
      }

      // Compute local topographic prominence against 4 cardinal neighbors (~2 km offset).
      let neighborSum = 0;
      for (let c = 0; c < 4; c++) {
        const nb = destinationPoint(position, c * 90, 2000);
        neighborSum += sampleElevation(nb);
      }
      const meanNeighbor = neighborSum / 4;
      const prominenceM = elevationM - meanNeighbor;
      const ridgeScore = elevationM + Math.max(0, prominenceM) * 0.45;

      rawPoints.push({
        position,
        elevationM,
        prominenceM,
        distanceKm: radiusKm,
        bearingDeg,
        ridgeScore,
      });
    }
  }

  rawPoints.sort((a, b) => b.ridgeScore - a.ridgeScore);

  const selectSeparated = (minSepM: number): RawRidgeCandidate[] => {
    const picked: RawRidgeCandidate[] = [];
    for (const pt of rawPoints) {
      if (picked.length >= MAX_CANDIDATES_TO_SCORE) {
        break;
      }
      let tooClose = false;
      for (const existing of picked) {
        if (haversineDistanceMeters(pt.position, existing.position) < minSepM) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) {
        picked.push(pt);
      }
    }
    return picked;
  };

  let selected = selectSeparated(PRIMARY_MIN_SEPARATION_M);
  if (selected.length < 6) {
    selected = selectSeparated(FALLBACK_MIN_SEPARATION_M);
  }
  return selected;
}

/**
 * Pure terrain-aware gap-filler site optimizer.
 * Harvests strictly land-only (> 0.5 m DEM) elevated ridge candidates around `defendedTarget`,
 * scores each candidate as `[...existingRadars, candidate]` (capturing full IACCS datalink
 * synergy when networked mode is ON), and returns the Top 3 ranked ridge sites.
 *
 * Returns `null` if cancelled via `options.shouldCancel`.
 */
export function optimizeGapFillerSites(
  defendedTarget: DefendedTarget,
  existingRadars: readonly RadarSite[],
  target: TargetProfile,
  threat: ThreatProfile,
  config: SiteOptimizerConfig,
  sampleElevation: ElevationSampler,
  options?: SiteOptimizerOptions,
): SiteOptimizerResult | null {
  const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const shouldCancel = options?.shouldCancel;

  const baselineRose =
    options?.baselineRose ??
    computeVulnerabilityRose(defendedTarget, existingRadars, target, threat, sampleElevation, {
      corridorLengthKm: config.corridorLengthKm,
      enforceKeepOut: config.enforceKeepOut,
      keepOutMode: config.keepOutMode,
      networkedIaccs: config.networkedIaccs,
      atmosphere: options?.atmosphere,
      standoffJammer: options?.standoffJammer,
      selfProtectionJamming: options?.selfProtectionJamming,
      shouldCancel,
    });
  if (!baselineRose) {
    return null;
  }

  const vulnerableBearings = baselineRose.bearings.filter((b) => b.status !== 'defended');
  if (vulnerableBearings.length === 0) {
    const computeTimeMs = Math.round(
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startMs,
    );
    return {
      targetId: defendedTarget.id,
      presetId: config.presetId,
      baselineDefendedCount: baselineRose.defendedCount,
      baselineSecurityPct: baselineRose.perimeterSecurityPct,
      totalBlindBearings: 0,
      evaluatedCandidates: 0,
      candidates: [],
      message:
        'Perimeter is already 100% defended (36/36 bearings) — no blind corridors to fill under current threat settings.',
      computeTimeMs,
    };
  }

  const landCandidates = harvestElevatedLandCandidates(
    defendedTarget.position,
    config.minRadiusKm,
    config.maxRadiusKm,
    sampleElevation,
  );

  if (landCandidates.length === 0) {
    const computeTimeMs = Math.round(
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startMs,
    );
    return {
      targetId: defendedTarget.id,
      presetId: config.presetId,
      baselineDefendedCount: baselineRose.defendedCount,
      baselineSecurityPct: baselineRose.perimeterSecurityPct,
      totalBlindBearings: vulnerableBearings.length,
      evaluatedCandidates: 0,
      candidates: [],
      message: `No land elevation sites (> ${MIN_LAND_ELEVATION_M} m DEM) found within ${config.minRadiusKm}–${config.maxRadiusKm} km ring.`,
      computeTimeMs,
    };
  }

  const presetShort = RADAR_PRESETS[config.presetId].shortName;
  const scored: ScoredCandidate[] = [];

  // Stage 2: Score each ridge candidate with full network synergy ([...existingRadars, candidate]).
  for (let cIdx = 0; cIdx < landCandidates.length; cIdx++) {
    if (shouldCancel && shouldCancel()) {
      return null;
    }

    const raw = landCandidates[cIdx];
    if (!raw) continue;

    const candidateSite = createRadarFromPreset(
      config.presetId,
      raw.position,
      '__opt_candidate__',
      {
        label: `${presetShort} Ridge`,
        sectorAzimuthDeg: Math.round(raw.bearingDeg) % 360,
      },
    );
    const augmentedRadars: readonly RadarSite[] = [...existingRadars, candidateSite];

    let closedCount = 0;
    let marginalUpgradedCount = 0;
    const closedBearingsDeg: number[] = [];

    for (const vuln of vulnerableBearings) {
      const res = evaluateBearingCorridor(
        vuln.bearingDeg,
        defendedTarget,
        augmentedRadars,
        target,
        threat,
        sampleElevation,
        {
          corridorLengthKm: config.corridorLengthKm,
          enforceKeepOut: config.enforceKeepOut,
          keepOutMode: config.keepOutMode,
          networkedIaccs: config.networkedIaccs,
          atmosphere: options?.atmosphere,
          standoffJammer: options?.standoffJammer,
          selfProtectionJamming: options?.selfProtectionJamming,
          sampleCount: COARSE_SAMPLES,
          rayStepMeters: COARSE_RAY_STEP_M,
          maxRaySteps: COARSE_MAX_RAY_STEPS,
          shouldCancel,
        },
      );
      if (!res) {
        return null;
      }
      if (res.status === 'defended') {
        closedCount += 1;
        closedBearingsDeg.push(vuln.bearingDeg);
      } else if (res.status === 'marginal' && vuln.status === 'blind') {
        marginalUpgradedCount += 1;
      }
    }

    scored.push({
      raw,
      closedCount,
      marginalUpgradedCount,
      closedBearingsDeg,
    });

    if (options?.onProgress && ((cIdx + 1) % 4 === 0 || cIdx === landCandidates.length - 1)) {
      options.onProgress(cIdx + 1, landCandidates.length);
    }
  }

  scored.sort(
    (a, b) =>
      b.closedCount - a.closedCount ||
      b.marginalUpgradedCount - a.marginalUpgradedCount ||
      b.raw.elevationM - a.raw.elevationM,
  );

  // Stage 3: Exact full-resolution verification on the Top 3 candidates.
  const topRaw = scored.slice(0, 3);
  const verified: OptimizedSiteCandidate[] = [];

  for (let idx = 0; idx < topRaw.length; idx++) {
    if (shouldCancel && shouldCancel()) {
      return null;
    }
    const item = topRaw[idx];
    if (!item) continue;

    const candidateSite = createRadarFromPreset(
      config.presetId,
      item.raw.position,
      `__opt_top_${idx + 1}__`,
      {
        label: `${presetShort} Ridge #${idx + 1}`,
        sectorAzimuthDeg: Math.round(item.raw.bearingDeg) % 360,
      },
    );
    const augmentedRadars: readonly RadarSite[] = [...existingRadars, candidateSite];

    const exactClosed: number[] = [];
    for (const vuln of vulnerableBearings) {
      const res = evaluateBearingCorridor(
        vuln.bearingDeg,
        defendedTarget,
        augmentedRadars,
        target,
        threat,
        sampleElevation,
        {
          corridorLengthKm: config.corridorLengthKm,
          enforceKeepOut: config.enforceKeepOut,
          keepOutMode: config.keepOutMode,
          networkedIaccs: config.networkedIaccs,
          atmosphere: options?.atmosphere,
          standoffJammer: options?.standoffJammer,
          selfProtectionJamming: options?.selfProtectionJamming,
          sampleCount: DEFAULT_ROSE_SAMPLES,
          rayStepMeters: DEFAULT_ROSE_RAY_STEP_M,
          maxRaySteps: DEFAULT_ROSE_MAX_RAY_STEPS,
          shouldCancel,
        },
      );
      if (!res) {
        return null;
      }
      if (res.status === 'defended') {
        exactClosed.push(vuln.bearingDeg);
      }
    }

    const projectedDefended = Math.min(
      ROSE_BEARING_COUNT,
      baselineRose.defendedCount + exactClosed.length,
    );
    const projectedSecurityPct = Number(((projectedDefended / ROSE_BEARING_COUNT) * 100).toFixed(1));
    const rank = (idx + 1) as 1 | 2 | 3;

    verified.push({
      rank,
      presetId: config.presetId,
      position: item.raw.position,
      elevationM: Math.round(item.raw.elevationM),
      distanceFromTargetKm: Number(item.raw.distanceKm.toFixed(1)),
      bearingFromTargetDeg: Math.round(item.raw.bearingDeg) % 360,
      blindBearingsClosed: exactClosed.length,
      closedBearingsDeg: exactClosed,
      baselineDefendedCount: baselineRose.defendedCount,
      projectedDefendedCount: projectedDefended,
      baselineSecurityPct: baselineRose.perimeterSecurityPct,
      projectedSecurityPct,
      label: `${presetShort} ${compassLabel(item.raw.bearingDeg)} Ridge`,
    });
  }

  // Re-sort top 3 by exact verified count in case coarse->fine broke a tie.
  verified.sort(
    (a, b) => b.blindBearingsClosed - a.blindBearingsClosed || b.elevationM - a.elevationM,
  );

  const rankedFinal: OptimizedSiteCandidate[] = verified.map((c, idx) => ({
    ...c,
    rank: (idx + 1) as 1 | 2 | 3,
  }));

  const bestClosed = rankedFinal[0]?.blindBearingsClosed ?? 0;
  const message =
    bestClosed === 0
      ? `No single ${presetShort} site inside ${config.minRadiusKm}–${config.maxRadiusKm} km closes a full blind corridor — try a longer-range SAM, wider ring, or enable Networked IACCS.`
      : null;

  const computeTimeMs = Math.round(
    (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startMs,
  );

  return {
    targetId: defendedTarget.id,
    presetId: config.presetId,
    baselineDefendedCount: baselineRose.defendedCount,
    baselineSecurityPct: baselineRose.perimeterSecurityPct,
    totalBlindBearings: vulnerableBearings.length,
    evaluatedCandidates: landCandidates.length,
    candidates: rankedFinal,
    message,
    computeTimeMs,
  };
}
