import { RADAR_PRESETS } from '../data/radarPresets';
import type {
  InterceptVerdict,
  PathAnalysisResult,
  PathSample,
  PathSampleState,
} from '../types/analysis';
import type {
  AtmospherePreset,
  GeoPoint,
  RadarSite,
  StandoffJammer,
  TargetProfile,
  ThreatProfile,
} from '../types/domain';
import type { DefendedTarget, KeepOutMode } from '../types/simulation';
import {
  buildBallisticTrajectorySamples,
  canBatteryEngageThreatAtAlt,
  getThreatFlightProfile,
  isBallisticThreat,
} from './ballisticProfile';
import { canSamReceiveRemoteCue, evaluateIaccsConnectivity } from './c2Network';
import { canCuasEngageThreatAtRange } from './cuasMath';
import {
  DOPPLER_NOTCH_SCAN_DROP_THRESHOLD,
  EFFECTIVE_EARTH_RADIUS_M,
} from './constants';
import { runDeterministicEngagement } from './engagementEngine';
import {
  computeSpjRangeFactor,
  evaluateJammerOnRadar,
  jammerRangeFactorForAzimuth,
  type RadarJammerProfile,
} from './ewMath';
import {
  computeDopplerNotchFactor,
  computeEffectiveRcsM2,
  computeKnifeEdgeRangeFactor,
  computePeakEffectiveRangeKm,
  computeTargetAspectDeg,
  destinationPoint,
  earthCurvatureDropMeters,
  effectiveRangeKmForRcs,
  elevationAngleRad,
  getAtmosphereParams,
  haversineDistanceMeters,
  initialBearingDeg,
  isAzimuthInSector,
  isWithinElevationCone,
  radarAltitudeMsl,
  targetAltitudeMsl,
} from './radarMath';
import type { DemZoom, ElevationSampler } from './terrarium';

export const IACCS_HANDOFF_LATENCY_SEC = 2.0;
export const IACCS_PK_MODIFIER = 0.94;
export const TERMINAL_DEBRIS_KEEPOUT_KM = 2.5;

/**
 * Resolves the active Keep-Out mode from optional `keepOutMode` and legacy `enforceKeepOut`.
 */
export function resolveKeepOutMode(
  keepOutMode?: KeepOutMode,
  enforceKeepOut?: boolean,
): KeepOutMode {
  if (keepOutMode !== undefined) {
    return keepOutMode;
  }
  return enforceKeepOut === false ? 'off' : 'threat_aware';
}

/**
 * Computes the effective keep-out radius (km) around `defendedTarget` for a given threat:
 * - `'off'` -> `0 km`
 * - `'strict_standoff'` -> full `defendedTarget.keepOutRadiusKm` (15–30 km) for all threats
 * - `'threat_aware'` -> full `defendedTarget.keepOutRadiusKm` for manned/non-expendable strike
 *   aircraft (`!threat.isExpendable`), and `2.5 km` terminal debris radius (`TERMINAL_DEBRIS_KEEPOUT_KM`)
 *   for expendable cruise missiles & OWA drones (`threat.isExpendable`).
 */
export function resolveEffectiveKeepOutKm(
  defendedTarget: DefendedTarget | null,
  threat: ThreatProfile,
  mode: KeepOutMode = 'threat_aware',
): number {
  if (!defendedTarget || mode === 'off') {
    return 0;
  }
  const targetRadiusKm = Math.max(0, defendedTarget.keepOutRadiusKm);
  if (targetRadiusKm <= 0) {
    return 0;
  }
  if (mode === 'strict_standoff') {
    return targetRadiusKm;
  }
  return threat.isExpendable
    ? Math.min(targetRadiusKm, TERMINAL_DEBRIS_KEEPOUT_KM)
    : targetRadiusKm;
}

export interface RouteSamplePoint {
  readonly distanceKm: number;
  readonly position: GeoPoint;
  readonly headingDeg: number;
}

export interface PathAnalysisOptions {
  readonly sampleCount?: number;
  readonly rayStepMeters?: number;
  readonly maxRaySteps?: number;
  readonly networkedIaccs?: boolean;
  readonly engagementMode?: 'active' | 'fast_screening';
  readonly defendedTarget?: DefendedTarget | null;
  readonly effectiveKeepOutKm?: number;
  readonly atmosphere?: AtmospherePreset;
  readonly standoffJammer?: StandoffJammer | null;
  readonly selfProtectionJamming?: boolean;
  readonly routeDemZoom?: DemZoom;
  readonly apogeeOverrideMeters?: number;
  readonly shouldCancel?: () => boolean;
}

interface RadarLosEvaluation {
  readonly visible: boolean;
  readonly inRangeAndSector: boolean;
  readonly distanceM: number;
  readonly slantRangeM: number;
  readonly minVisibleAltitudeMsl: number | null;
}

interface PreparedRadar {
  readonly radar: RadarSite;
  readonly groundElevM: number;
  readonly antennaAltMsl: number;
  readonly effectiveRangeM: number;
  readonly engagementRangeM: number;
  readonly minRangeM: number;
  readonly maxCeilingM: number;
  readonly isSamBattery: boolean;
  readonly isSensorOnly: boolean;
  readonly operational: boolean;
  readonly jamProfile: RadarJammerProfile;
}

interface BatteryLockTracker {
  continuousLockSec: number;
  lockStartTimeSec: number | null;
  bestMarginSec: number;
  bestMarginRangeKm: number | null;
  bestMarginRemote: boolean;
  bestMarginCueingLabel: string | null;
  longestLockSec: number;
}

const DEFAULT_SAMPLE_COUNT = 300;
const MIN_SAMPLE_COUNT = 2;
const MAX_SAMPLE_COUNT = 400;
const DEFAULT_RAY_STEP_M = 450;
const DEFAULT_MAX_RAY_STEPS = 220;
const MARGINAL_THRESHOLD_SEC = 3.0;

/**
 * Computes total geodesic route length in meters across ordered waypoints.
 */
export function computeRouteLengthMeters(waypoints: readonly GeoPoint[]): number {
  if (waypoints.length < 2) {
    return 0;
  }
  let total = 0;
  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i];
    const b = waypoints[i + 1];
    if (a && b) {
      total += haversineDistanceMeters(a, b);
    }
  }
  return total;
}

/**
 * Samples a multi-waypoint geodesic route at uniform arc-length intervals.
 */
export function sampleRouteWaypoints(
  waypoints: readonly GeoPoint[],
  sampleCount: number = DEFAULT_SAMPLE_COUNT,
): readonly RouteSamplePoint[] {
  if (waypoints.length < 2) {
    return [];
  }

  const segLengths: number[] = [];
  const segBearings: number[] = [];
  let totalLengthM = 0;

  for (let i = 0; i < waypoints.length - 1; i++) {
    const start = waypoints[i];
    const end = waypoints[i + 1];
    if (!start || !end) {
      continue;
    }
    const len = haversineDistanceMeters(start, end);
    segLengths.push(len);
    segBearings.push(len > 0 ? initialBearingDeg(start, end) : 0);
    totalLengthM += len;
  }

  if (totalLengthM <= 0) {
    const first = waypoints[0];
    if (!first) return [];
    return [{ distanceKm: 0, position: first, headingDeg: 0 }];
  }

  const count = Math.min(MAX_SAMPLE_COUNT, Math.max(MIN_SAMPLE_COUNT, Math.floor(sampleCount)));
  const results: RouteSamplePoint[] = [];

  let segIdx = 0;
  let segAccumM = 0;

  for (let i = 0; i < count; i++) {
    const targetDistM = i === count - 1 ? totalLengthM : (i / (count - 1)) * totalLengthM;

    while (
      segIdx < segLengths.length - 1 &&
      segAccumM + (segLengths[segIdx] ?? 0) < targetDistM
    ) {
      segAccumM += segLengths[segIdx] ?? 0;
      segIdx += 1;
    }

    const segStart = waypoints[segIdx];
    const segEnd = waypoints[segIdx + 1];
    const segLen = segLengths[segIdx] ?? 0;
    const bearing = segBearings[segIdx] ?? 0;

    if (!segStart || !segEnd) {
      break;
    }

    const localDistM = Math.max(0, Math.min(segLen, targetDistM - segAccumM));
    const position =
      i === count - 1
        ? segEnd
        : localDistM === 0
          ? segStart
          : destinationPoint(segStart, bearing, localDistM);

    results.push({
      distanceKm: targetDistM / 1000,
      position,
      headingDeg: bearing,
    });
  }

  return results;
}

/**
 * Evaluates exact 4/3-Earth curvature + DEM terrain line-of-sight between a radar
 * and a target position at targetMsl, returning visibility and the minimum visible
 * radar floor altitude (meters MSL) above the target location.
 */
export function evaluateRadarPointLos(
  prepared: PreparedRadar,
  targetPoint: GeoPoint,
  targetTerrainM: number,
  targetMsl: number,
  sampleElevation: ElevationSampler,
  rayStepMeters: number = DEFAULT_RAY_STEP_M,
  maxRaySteps: number = DEFAULT_MAX_RAY_STEPS,
  effectiveRangeMOverride?: number,
  effectiveRadiusMeters: number = EFFECTIVE_EARTH_RADIUS_M,
  useSlantRangeCheck = false,
): RadarLosEvaluation {
  if (!prepared.operational) {
    return {
      visible: false,
      inRangeAndSector: false,
      distanceM: 0,
      slantRangeM: 0,
      minVisibleAltitudeMsl: null,
    };
  }

  const activeRangeM = effectiveRangeMOverride ?? prepared.effectiveRangeM;
  const distanceM = haversineDistanceMeters(prepared.radar.position, targetPoint);
  const slantRangeM = Math.hypot(distanceM, targetMsl - prepared.antennaAltMsl);
  if ((useSlantRangeCheck ? slantRangeM : distanceM) > activeRangeM) {
    return {
      visible: false,
      inRangeAndSector: false,
      distanceM,
      slantRangeM,
      minVisibleAltitudeMsl: null,
    };
  }

  const bearing = distanceM > 1 ? initialBearingDeg(prepared.radar.position, targetPoint) : 0;
  if (
    !isAzimuthInSector(
      bearing,
      prepared.radar.sectorAzimuthDeg,
      prepared.radar.sectorWidthDeg,
      prepared.radar.sectorEnabled,
    )
  ) {
    return {
      visible: false,
      inRangeAndSector: false,
      distanceM,
      slantRangeM,
      minVisibleAltitudeMsl: null,
    };
  }

  // Enforce overhead cone of silence (elevationAngle <= maxElevationDeg).
  if (
    !isWithinElevationCone(
      targetMsl,
      prepared.antennaAltMsl,
      distanceM,
      prepared.radar.maxElevationDeg,
      effectiveRadiusMeters,
    )
  ) {
    return {
      visible: false,
      inRangeAndSector: true,
      distanceM,
      slantRangeM,
      minVisibleAltitudeMsl: null,
    };
  }

  if (distanceM < 1) {
    const visible = targetMsl > targetTerrainM;
    return {
      visible,
      inRangeAndSector: true,
      distanceM,
      slantRangeM,
      minVisibleAltitudeMsl: targetTerrainM,
    };
  }

  const steps = Math.max(
    8,
    Math.min(maxRaySteps, Math.ceil(distanceM / Math.max(100, rayStepMeters))),
  );
  const stepM = distanceM / steps;

  let maxTerrainAngle = Number.NEGATIVE_INFINITY;
  let maxTerrainDistM = 0;
  for (let k = 1; k < steps; k++) {
    const d = k * stepM;
    const pt = destinationPoint(prepared.radar.position, bearing, d);
    const terrainM = sampleElevation(pt);
    const angle = elevationAngleRad(
      terrainM,
      prepared.antennaAltMsl,
      d,
      effectiveRadiusMeters,
    );
    if (angle > maxTerrainAngle) {
      maxTerrainAngle = angle;
      maxTerrainDistM = d;
    }
  }

  const targetAngle = elevationAngleRad(
    targetMsl,
    prepared.antennaAltMsl,
    distanceM,
    effectiveRadiusMeters,
  );
  let visible = targetMsl > targetTerrainM && targetAngle > maxTerrainAngle;
  if (!visible && targetMsl > targetTerrainM && maxTerrainDistM > 1) {
    const d2 = distanceM - maxTerrainDistM;
    if (d2 > 1) {
      const excessM =
        (Math.tan(maxTerrainAngle) - Math.tan(targetAngle)) * maxTerrainDistM;
      const fDiff = computeKnifeEdgeRangeFactor(
        excessM,
        maxTerrainDistM,
        d2,
        prepared.radar.radarBand,
      );
      if (fDiff > 0 && distanceM <= activeRangeM * fDiff) {
        visible = true;
      }
    }
  }

  const dropM = earthCurvatureDropMeters(distanceM, effectiveRadiusMeters);
  const horizonFloorMsl = Number.isFinite(maxTerrainAngle)
    ? prepared.antennaAltMsl + dropM + Math.tan(maxTerrainAngle) * distanceM
    : targetTerrainM;
  const minVisibleAltitudeMsl = Math.max(targetTerrainM, horizonFloorMsl);

  return {
    visible,
    inRangeAndSector: true,
    distanceM,
    slantRangeM,
    minVisibleAltitudeMsl,
  };
}

/**
 * Pure attack vector analyzer & intercept feasibility engine.
 * Evaluates every sample along the route against all enabled radars using the exact
 * same 4/3-Earth curvature, DEM terrain raycasting, directional sector, and RCS math
 * as the viewshed raycaster. Supports both Autonomous and Networked IACCS (Engage-on-Remote) modes.
 *
 * Returns `null` if cancelled mid-computation.
 */
export function analyzeAttackPath(
  waypoints: readonly GeoPoint[],
  radars: readonly RadarSite[],
  target: TargetProfile,
  threat: ThreatProfile,
  sampleElevation: ElevationSampler,
  options?: PathAnalysisOptions,
): PathAnalysisResult | null {
  const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const shouldCancel = options?.shouldCancel;
  const networkedIaccs = options?.networkedIaccs ?? false;
  const defendedTarget = options?.defendedTarget ?? null;
  const effectiveKeepOutKm = Math.max(0, options?.effectiveKeepOutKm ?? 0);
  const effectiveKeepOutM = effectiveKeepOutKm * 1000;
  const atmosphere = options?.atmosphere ?? 'standard';
  const atm = getAtmosphereParams(atmosphere);
  const standoffJammer = options?.standoffJammer ?? null;
  const selfProtectionJamming = options?.selfProtectionJamming ?? false;

  const routePoints = sampleRouteWaypoints(
    waypoints,
    options?.sampleCount ?? DEFAULT_SAMPLE_COUNT,
  );
  if (routePoints.length < 2) {
    const emptyVerdict: InterceptVerdict = {
      level: 'evaded',
      label: 'NO ROUTE',
      summary: 'Plot at least 2 waypoints to simulate an attack vector.',
      totalExposureSec: 0,
      totalLockSec: 0,
      longestContinuousLockSec: 0,
      exposedDistancePct: 0,
      firstDetectionSampleIndex: null,
      firstDetectionKm: null,
      firstDetectionTimeSec: null,
      firstDetectionPosition: null,
      firstDetectingRadarLabel: null,
      interceptSampleIndex: null,
      interceptKm: null,
      interceptTimeSec: null,
      interceptPosition: null,
      interceptingRadarId: null,
      interceptingRadarLabel: null,
      interceptSlantRangeKm: null,
      engagedViaDatalink: false,
      cueingSensorLabel: null,
      peakSimultaneousLocks: 0,
    };
    return {
      totalDistanceKm: 0,
      totalDurationSec: 0,
      samples: [],
      verdict: emptyVerdict,
      interceptorFlights: [],
      threatDestroyedTimeSec: null,
      firstFirmTrackTimeSec: null,
      computeTimeMs: 0,
    };
  }

  const speedMps = Math.max(1, (threat.speedKmh * 1000) / 3600);
  const totalDistanceKm = routePoints[routePoints.length - 1]?.distanceKm ?? 0;
  const ballisticMode = isBallisticThreat(threat);
  const terrainElevsM: number[] = routePoints.map((rp) => sampleElevation(rp.position));
  const ballisticTraj = ballisticMode
    ? buildBallisticTrajectorySamples(
        routePoints,
        terrainElevsM,
        threat,
        options?.apogeeOverrideMeters,
      )
    : null;
  const totalDurationSec = ballisticTraj
    ? ballisticTraj.totalDurationSec
    : (totalDistanceKm * 1000) / speedMps;

  const c2Connectivity = evaluateIaccsConnectivity(radars);

  const preparedRadars: PreparedRadar[] = radars
    .filter((r) => r.enabled && RADAR_PRESETS[r.presetId].category !== 'c2')
    .map((radar) => {
      const preset = RADAR_PRESETS[radar.presetId];
      const groundElevM = sampleElevation(radar.position);
      const antennaAltMsl = radarAltitudeMsl(radar, groundElevM);
      const peakRangeKm = computePeakEffectiveRangeKm(radar, target.rcsM2, threat, atmosphere);
      const effectiveRangeM = peakRangeKm * 1000;
      const isSensorOnly = preset.category === 'airborne' || preset.category === 'ewr';
      const isSamBattery = !isSensorOnly && radar.missileSpeedMps > 0;
      const engagementRangeKm =
        radar.engagementRangeKm > 0 ? radar.engagementRangeKm : radar.refRangeKm;
      const engagementRangeM = isSamBattery ? engagementRangeKm * 1000 : 0;
      const operational =
        effectiveRangeM > 0 &&
        !(radar.mountReference === 'msl' && antennaAltMsl <= groundElevM);
      const jamProfile = evaluateJammerOnRadar(
        radar,
        antennaAltMsl,
        standoffJammer,
        sampleElevation,
        atm.effectiveEarthRadiusM,
      );
      return {
        radar,
        groundElevM,
        antennaAltMsl,
        effectiveRangeM,
        engagementRangeM,
        minRangeM: preset.minRangeKm * 1000,
        maxCeilingM: preset.maxCeilingMeters,
        isSamBattery,
        isSensorOnly,
        operational,
        jamProfile,
      };
    });

  const radarById = new Map<string, PreparedRadar>();
  const trackers = new Map<string, BatteryLockTracker>();
  for (const pr of preparedRadars) {
    radarById.set(pr.radar.id, pr);
    if (pr.isSamBattery) {
      trackers.set(pr.radar.id, {
        continuousLockSec: 0,
        lockStartTimeSec: null,
        bestMarginSec: Number.NEGATIVE_INFINITY,
        bestMarginRangeKm: null,
        bestMarginRemote: false,
        bestMarginCueingLabel: null,
        longestLockSec: 0,
      });
    }
  }

  const rayStepM = options?.rayStepMeters ?? DEFAULT_RAY_STEP_M;
  const maxRaySteps = options?.maxRaySteps ?? DEFAULT_MAX_RAY_STEPS;
  const samples: PathSample[] = [];

  let totalExposureSec = 0;
  let totalLockSec = 0;
  let exposedSamples = 0;
  let peakSimultaneousLocks = 0;

  let firstDetectionSampleIndex: number | null = null;
  let firstDetectionKm: number | null = null;
  let firstDetectionTimeSec: number | null = null;
  let firstDetectionPosition: GeoPoint | null = null;
  let firstDetectingRadarLabel: string | null = null;

  let interceptSampleIndex: number | null = null;
  let interceptKm: number | null = null;
  let interceptTimeSec: number | null = null;
  let interceptPosition: GeoPoint | null = null;
  let interceptingRadarId: string | null = null;
  let interceptingRadarLabel: string | null = null;
  let interceptSlantRangeKm: number | null = null;
  let interceptEngagedViaDatalink = false;
  let interceptCueingSensorLabel: string | null = null;
  let interceptReactionSec = 0;
  let interceptFlyoutSec = 0;

  let lateSampleIndex: number | null = null;
  let lateKm: number | null = null;
  let lateTimeSec: number | null = null;
  let latePosition: GeoPoint | null = null;
  let lateRadarId: string | null = null;
  let lateRadarLabel: string | null = null;
  let lateSlantRangeKm: number | null = null;
  let lateEngagedViaDatalink = false;
  let lateCueingSensorLabel: string | null = null;
  let lateDistToTargetKm: number | null = null;

  const dtSec = routePoints.length > 1 ? totalDurationSec / (routePoints.length - 1) : 0;

  for (let idx = 0; idx < routePoints.length; idx++) {
    if (shouldCancel && idx % 20 === 0 && shouldCancel()) {
      return null;
    }

    const pt = routePoints[idx];
    if (!pt) continue;

    const bSample = ballisticTraj?.samples[idx];
    const prevBSample = idx > 0 ? ballisticTraj?.samples[idx - 1] : undefined;
    const timeSec = bSample ? bSample.timeSec : (pt.distanceKm * 1000) / speedMps;
    const sampleDtSec = bSample
      ? prevBSample
        ? Math.max(0, bSample.timeSec - prevBSample.timeSec)
        : 0
      : dtSec;
    const terrainElevationM = terrainElevsM[idx] ?? sampleElevation(pt.position);
    const tgtMsl = bSample ? bSample.altitudeMsl : targetAltitudeMsl(target, terrainElevationM);
    const sampleSpeedMps = bSample ? bSample.speedMps : speedMps;

    const detectingRadarIds: string[] = [];
    const detectingLabels: string[] = [];
    let primaryCueingLabel: string | null = null;
    const lockingRadarIds: string[] = [];
    const remoteLockingRadarIds: string[] = [];
    const lockingSlantRangeById = new Map<string, number>();
    const organicLockSet = new Set<string>();
    let nearestDetectingRangeKm: number | null = null;
    let minVisibleAltitudeMsl: number | null = null;
    let hasCleanUnnotchedDetect = false;
    let hasNotchedDetect = false;
    const tgtAglM = Math.max(0, tgtMsl - terrainElevationM);

    // Pass 1: Evaluate organic aspect-dependent RF LOS, EW burn-through & overhead cone.
    for (const pr of preparedRadars) {
      const aspectDeg = computeTargetAspectDeg(pt.position, pt.headingDeg, pr.radar.position);
      const effRcsM2 = computeEffectiveRcsM2(target.rcsM2, threat, pr.radar.radarBand, aspectDeg);
      const bandRain = atm.bandRangeFactor[pr.radar.radarBand];
      const brgRadarToTarget = initialBearingDeg(pr.radar.position, pt.position);
      const ewFactor =
        jammerRangeFactorForAzimuth(pr.jamProfile, brgRadarToTarget) *
        computeSpjRangeFactor(threat, pr.radar.radarBand, selfProtectionJamming);
      const dynamicRangeM =
        effectiveRangeKmForRcs(pr.radar.refRangeKm, effRcsM2, pr.radar.maxInstrumentalRangeKm) *
        bandRain *
        ewFactor *
        1000;

      const los = evaluateRadarPointLos(
        pr,
        pt.position,
        terrainElevationM,
        tgtMsl,
        sampleElevation,
        rayStepM,
        maxRaySteps,
        dynamicRangeM,
        atm.effectiveEarthRadiusM,
        ballisticMode,
      );

      if (los.inRangeAndSector && los.minVisibleAltitudeMsl !== null) {
        if (
          minVisibleAltitudeMsl === null ||
          los.minVisibleAltitudeMsl < minVisibleAltitudeMsl
        ) {
          minVisibleAltitudeMsl = los.minVisibleAltitudeMsl;
        }
      }

      if (!los.visible) {
        continue;
      }

      const notchFactor = computeDopplerNotchFactor(
        pr.radar.radarBand,
        tgtAglM,
        terrainElevationM,
        sampleSpeedMps,
        aspectDeg,
      );
      if (notchFactor < DOPPLER_NOTCH_SCAN_DROP_THRESHOLD) {
        hasNotchedDetect = true;
      } else {
        hasCleanUnnotchedDetect = true;
      }

      detectingRadarIds.push(pr.radar.id);
      detectingLabels.push(pr.radar.label);
      if (pr.isSensorOnly || primaryCueingLabel === null) {
        primaryCueingLabel = pr.radar.label;
      }

      const rangeKm = los.distanceM / 1000;
      if (nearestDetectingRangeKm === null || rangeKm < nearestDetectingRangeKm) {
        nearestDetectingRangeKm = rangeKm;
      }

      // Organic ground SAM lock: radar sees target AND target is within kinematic envelope, altitude floor, BMD tier & C-UAS rules.
      const checkRangeM = ballisticMode ? los.slantRangeM : los.distanceM;
      if (
        pr.isSamBattery &&
        los.distanceM >= pr.minRangeM &&
        checkRangeM <= pr.engagementRangeM &&
        canBatteryEngageThreatAtAlt(pr.radar, threat, tgtMsl) &&
        canCuasEngageThreatAtRange(pr.radar, threat, tgtMsl, los.distanceM)
      ) {
        organicLockSet.add(pr.radar.id);
        lockingRadarIds.push(pr.radar.id);
        lockingSlantRangeById.set(pr.radar.id, los.slantRangeM);
      }
    }

    // Pass 2 (IACCS Engage-on-Remote): If networked mode is ON and ANY friendly sensor holds clear
    // radar LOS, allow valley-masked SAMs to engage if linked via surviving IACCS C2 connectivity.
    if (networkedIaccs && detectingRadarIds.length > 0 && tgtMsl > terrainElevationM) {
      for (const pr of preparedRadars) {
        if (!pr.isSamBattery || !pr.operational || organicLockSet.has(pr.radar.id)) {
          continue;
        }
        if (!canSamReceiveRemoteCue(c2Connectivity, pr.radar.id, detectingRadarIds)) {
          continue;
        }
        if (!canBatteryEngageThreatAtAlt(pr.radar, threat, tgtMsl)) {
          continue;
        }
        const horizM = haversineDistanceMeters(pr.radar.position, pt.position);
        if (!canCuasEngageThreatAtRange(pr.radar, threat, tgtMsl, horizM)) {
          continue;
        }
        const slantRangeM = Math.hypot(horizM, tgtMsl - pr.antennaAltMsl);
        const checkRangeM = ballisticMode ? slantRangeM : horizM;
        if (horizM < pr.minRangeM || checkRangeM > pr.engagementRangeM) {
          continue;
        }
        if (pr.radar.sectorEnabled && horizM > 1) {
          const bearing = initialBearingDeg(pr.radar.position, pt.position);
          if (
            !isAzimuthInSector(
              bearing,
              pr.radar.sectorAzimuthDeg,
              pr.radar.sectorWidthDeg,
              true,
            )
          ) {
            continue;
          }
        }
        lockingRadarIds.push(pr.radar.id);
        remoteLockingRadarIds.push(pr.radar.id);
        lockingSlantRangeById.set(pr.radar.id, slantRangeM);
      }
    }

    const state: PathSampleState =
      lockingRadarIds.length > 0
        ? 'locked'
        : detectingRadarIds.length > 0
          ? 'detected'
          : 'undetected';

    if (state !== 'undetected') {
      exposedSamples += 1;
      if (idx > 0) {
        totalExposureSec += sampleDtSec;
      }
      if (firstDetectionSampleIndex === null) {
        firstDetectionSampleIndex = idx;
        firstDetectionKm = pt.distanceKm;
        firstDetectionTimeSec = timeSec;
        firstDetectionPosition = pt.position;
        const firstId = detectingRadarIds[0];
        firstDetectingRadarLabel = firstId ? (radarById.get(firstId)?.radar.label ?? null) : null;
      }
    }

    if (state === 'locked') {
      if (idx > 0) {
        totalLockSec += sampleDtSec;
      }
      if (lockingRadarIds.length > peakSimultaneousLocks) {
        peakSimultaneousLocks = lockingRadarIds.length;
      }
    }

    // Update continuous lock window per SAM battery (resets to 0 if re-masked by ridge).
    for (const [batteryId, tracker] of trackers.entries()) {
      const slantRangeM = lockingSlantRangeById.get(batteryId);
      const pr = radarById.get(batteryId);
      if (slantRangeM === undefined || !pr) {
        tracker.continuousLockSec = 0;
        tracker.lockStartTimeSec = null;
        continue;
      }

      if (tracker.lockStartTimeSec === null) {
        tracker.lockStartTimeSec = timeSec;
        tracker.continuousLockSec = 0;
      } else {
        tracker.continuousLockSec = timeSec - tracker.lockStartTimeSec;
      }

      if (tracker.continuousLockSec > tracker.longestLockSec) {
        tracker.longestLockSec = tracker.continuousLockSec;
      }

      const isRemote = !organicLockSet.has(batteryId);
      const handoffLatency = isRemote ? IACCS_HANDOFF_LATENCY_SEC : 0;
      const flyoutSec = slantRangeM / pr.radar.missileSpeedMps;
      const requiredSec = pr.radar.reactionTimeSec + handoffLatency + flyoutSec;
      const marginSec = tracker.continuousLockSec - requiredSec;

      if (marginSec > tracker.bestMarginSec) {
        tracker.bestMarginSec = marginSec;
        tracker.bestMarginRangeKm = slantRangeM / 1000;
        tracker.bestMarginRemote = isRemote;
        tracker.bestMarginCueingLabel = isRemote ? primaryCueingLabel : null;
      }

      if (marginSec >= 0 && interceptSampleIndex === null) {
        const distToAssetM =
          defendedTarget !== null
            ? haversineDistanceMeters(pt.position, defendedTarget.position)
            : null;
        const isInsideKeepOut =
          effectiveKeepOutM > 0 && distToAssetM !== null && distToAssetM <= effectiveKeepOutM;

        if (!isInsideKeepOut) {
          interceptSampleIndex = idx;
          interceptKm = pt.distanceKm;
          interceptTimeSec = timeSec;
          interceptPosition = pt.position;
          interceptingRadarId = pr.radar.id;
          interceptingRadarLabel = pr.radar.label;
          interceptSlantRangeKm = slantRangeM / 1000;
          interceptEngagedViaDatalink = isRemote;
          interceptCueingSensorLabel = isRemote ? primaryCueingLabel : null;
          interceptReactionSec = pr.radar.reactionTimeSec + handoffLatency;
          interceptFlyoutSec = flyoutSec;
        } else if (lateSampleIndex === null) {
          lateSampleIndex = idx;
          lateKm = pt.distanceKm;
          lateTimeSec = timeSec;
          latePosition = pt.position;
          lateRadarId = pr.radar.id;
          lateRadarLabel = pr.radar.label;
          lateSlantRangeKm = slantRangeM / 1000;
          lateEngagedViaDatalink = isRemote;
          lateCueingSensorLabel = isRemote ? primaryCueingLabel : null;
          lateDistToTargetKm = distToAssetM !== null ? distToAssetM / 1000 : null;
        }
      }
    }

    samples.push({
      distanceKm: pt.distanceKm,
      timeSec,
      position: pt.position,
      headingDeg: pt.headingDeg,
      terrainElevationM,
      targetAltitudeMsl: tgtMsl,
      minVisibleAltitudeMsl,
      state,
      detectingRadarIds,
      lockingRadarIds,
      remoteLockingRadarIds,
      cueingSensorLabels: detectingLabels,
      nearestDetectingRangeKm,
      inDopplerNotch: hasNotchedDetect && !hasCleanUnnotchedDetect,
      ...(bSample
        ? {
            instantSpeedMps: bSample.speedMps,
            pitchDeg: bSample.pitchDeg,
            flightPhase: bSample.phase,
          }
        : {}),
    });
  }

  let longestContinuousLockSec = 0;
  let closestMarginalMarginSec = Number.NEGATIVE_INFINITY;
  let closestMarginalBatteryLabel: string | null = null;
  let closestMarginalRangeKm: number | null = null;
  let closestMarginalRemote = false;
  let closestMarginalCueingLabel: string | null = null;

  for (const [batteryId, tracker] of trackers.entries()) {
    if (tracker.longestLockSec > longestContinuousLockSec) {
      longestContinuousLockSec = tracker.longestLockSec;
    }
    if (tracker.bestMarginSec > closestMarginalMarginSec) {
      closestMarginalMarginSec = tracker.bestMarginSec;
      closestMarginalBatteryLabel = radarById.get(batteryId)?.radar.label ?? null;
      closestMarginalRangeKm = tracker.bestMarginRangeKm;
      closestMarginalRemote = tracker.bestMarginRemote;
      closestMarginalCueingLabel = tracker.bestMarginCueingLabel;
    }
  }

  const exposedDistancePct =
    samples.length > 0 ? (exposedSamples / samples.length) * 100 : 0;

  const engagementMode = options?.engagementMode ?? 'active';
  const activeRun =
    engagementMode === 'active'
      ? runDeterministicEngagement(samples, radars, target, threat, sampleElevation, {
          networkedIaccs,
          defendedTarget,
          effectiveKeepOutKm,
          atmosphere,
          dtSec: ballisticMode ? 0.25 : 0.5,
        })
      : null;

  let verdict: InterceptVerdict;

  if (activeRun && activeRun.winningFlight && activeRun.threatDestroyedTimeSec !== null) {
    const wf = activeRun.winningFlight;
    const fl = wf.flight;
    const hitTime = fl.endTimeSec;
    // Find nearest sample index for compatibility with markers and 2D profile pins
    let hitSampleIdx = 0;
    let bestDt = Number.POSITIVE_INFINITY;
    for (let i = 0; i < samples.length; i++) {
      const d = Math.abs((samples[i]?.timeSec ?? 0) - hitTime);
      if (d < bestDt) {
        bestDt = d;
        hitSampleIdx = i;
      }
    }
    const hitSample = samples[hitSampleIdx];
    const hitPos = wf.interceptPosition ?? hitSample?.position ?? null;
    const hitDistKm = wf.interceptDistanceKm ?? hitSample?.distanceKm ?? 0;
    const distToTargetKm =
      defendedTarget !== null && hitPos !== null
        ? Number((haversineDistanceMeters(hitPos, defendedTarget.position) / 1000).toFixed(1))
        : null;
    const batteryObj = radarById.get(fl.batteryId);
    const slantKm =
      batteryObj && hitPos
        ? Math.hypot(
            haversineDistanceMeters(batteryObj.radar.position, hitPos),
            (wf.interceptAltitudeMsl ?? hitSample?.targetAltitudeMsl ?? 0) - batteryObj.antennaAltMsl,
          ) / 1000
        : 0;
    const pitbullNote =
      fl.pitbullTimeSec !== null ? ` · Pitbull T+${fl.pitbullTimeSec.toFixed(0)}s` : '';
    const pkNote = ` · Pk ${Math.round(fl.terminalPk * 100)}%`;
    const cueSuffix =
      fl.engagedViaDatalink && fl.cueingSensorLabel
        ? ` · IACCS via ${fl.cueingSensorLabel}`
        : '';

    verdict = {
      level: 'intercepted',
      label: 'INTERCEPTED',
      summary: `${fl.batteryLabel} intercepts at ${hitDistKm.toFixed(1)} km (Launch T+${fl.launchTimeSec.toFixed(0)}s → Hit T+${hitTime.toFixed(0)}s${pitbullNote}${pkNote}${cueSuffix}).`,
      totalExposureSec,
      totalLockSec,
      longestContinuousLockSec,
      exposedDistancePct,
      firstDetectionSampleIndex,
      firstDetectionKm,
      firstDetectionTimeSec,
      firstDetectionPosition,
      firstDetectingRadarLabel,
      interceptSampleIndex: hitSampleIdx,
      interceptKm: hitDistKm,
      interceptTimeSec: hitTime,
      interceptPosition: hitPos,
      interceptingRadarId: fl.batteryId,
      interceptingRadarLabel: fl.batteryLabel,
      interceptSlantRangeKm: slantKm,
      engagedViaDatalink: fl.engagedViaDatalink,
      cueingSensorLabel: fl.cueingSensorLabel,
      peakSimultaneousLocks,
      interceptInsideKeepOut: false,
      interceptDistToTargetKm: distToTargetKm,
      effectiveKeepOutKm,
    };
  } else if (activeRun && activeRun.lateKeepOutFlight) {
    const lf = activeRun.lateKeepOutFlight;
    const fl = lf.flight;
    const hitTime = fl.endTimeSec;
    let hitSampleIdx = 0;
    let bestDt = Number.POSITIVE_INFINITY;
    for (let i = 0; i < samples.length; i++) {
      const d = Math.abs((samples[i]?.timeSec ?? 0) - hitTime);
      if (d < bestDt) {
        bestDt = d;
        hitSampleIdx = i;
      }
    }
    const hitSample = samples[hitSampleIdx];
    const hitPos = lf.interceptPosition ?? hitSample?.position ?? null;
    const hitDistKm = lf.interceptDistanceKm ?? hitSample?.distanceKm ?? 0;
    const distToTargetKm = Number(
      (
        activeRun.lateKeepOutDistKm ??
        (defendedTarget && hitPos
          ? haversineDistanceMeters(hitPos, defendedTarget.position) / 1000
          : 0)
      ).toFixed(1),
    );
    const batteryObj = radarById.get(fl.batteryId);
    const slantKm =
      batteryObj && hitPos
        ? Math.hypot(
            haversineDistanceMeters(batteryObj.radar.position, hitPos),
            (lf.interceptAltitudeMsl ?? hitSample?.targetAltitudeMsl ?? 0) - batteryObj.antennaAltMsl,
          ) / 1000
        : 0;
    const targetName = defendedTarget?.name ?? 'target';
    const cueSuffix =
      fl.engagedViaDatalink && fl.cueingSensorLabel
        ? ` · IACCS via ${fl.cueingSensorLabel}`
        : '';

    verdict = {
      level: 'marginal',
      label: 'LATE HIT — INSIDE KEEP-OUT',
      summary: `${fl.batteryLabel} intercepted ${distToTargetKm.toFixed(1)} km from ${targetName} — inside ${effectiveKeepOutKm} km keep-out ring (Launch T+${fl.launchTimeSec.toFixed(0)}s → Hit T+${hitTime.toFixed(0)}s · Pk ${Math.round(fl.terminalPk * 100)}%${cueSuffix}).`,
      totalExposureSec,
      totalLockSec,
      longestContinuousLockSec,
      exposedDistancePct,
      firstDetectionSampleIndex,
      firstDetectionKm,
      firstDetectionTimeSec,
      firstDetectionPosition,
      firstDetectingRadarLabel,
      interceptSampleIndex: hitSampleIdx,
      interceptKm: hitDistKm,
      interceptTimeSec: hitTime,
      interceptPosition: hitPos,
      interceptingRadarId: fl.batteryId,
      interceptingRadarLabel: fl.batteryLabel,
      interceptSlantRangeKm: slantKm,
      engagedViaDatalink: fl.engagedViaDatalink,
      cueingSensorLabel: fl.cueingSensorLabel,
      peakSimultaneousLocks,
      interceptInsideKeepOut: true,
      interceptDistToTargetKm: distToTargetKm,
      effectiveKeepOutKm,
    };
  } else if (engagementMode === 'fast_screening' && interceptSampleIndex !== null && interceptingRadarLabel !== null) {
    const tti = interceptTimeSec ?? 0;
    const dist = interceptKm ?? 0;
    const slant = interceptSlantRangeKm ?? 0;
    const distToTargetKm =
      defendedTarget !== null && interceptPosition !== null
        ? Number((haversineDistanceMeters(interceptPosition, defendedTarget.position) / 1000).toFixed(1))
        : null;
    const cueSuffix =
      interceptEngagedViaDatalink && interceptCueingSensorLabel
        ? ` · IACCS cued via ${interceptCueingSensorLabel}`
        : '';
    verdict = {
      level: 'intercepted',
      label: 'INTERCEPTED',
      summary: `${interceptingRadarLabel} intercepts at ${dist.toFixed(1)} km (T+${tti.toFixed(0)}s · ${slant.toFixed(1)} km slant · ${interceptReactionSec.toFixed(0)}s react + ${interceptFlyoutSec.toFixed(0)}s flyout${cueSuffix}).`,
      totalExposureSec,
      totalLockSec,
      longestContinuousLockSec,
      exposedDistancePct,
      firstDetectionSampleIndex,
      firstDetectionKm,
      firstDetectionTimeSec,
      firstDetectionPosition,
      firstDetectingRadarLabel,
      interceptSampleIndex,
      interceptKm,
      interceptTimeSec,
      interceptPosition,
      interceptingRadarId,
      interceptingRadarLabel,
      interceptSlantRangeKm,
      engagedViaDatalink: interceptEngagedViaDatalink,
      cueingSensorLabel: interceptCueingSensorLabel,
      peakSimultaneousLocks,
      interceptInsideKeepOut: false,
      interceptDistToTargetKm: distToTargetKm,
      effectiveKeepOutKm,
    };
  } else if (engagementMode === 'fast_screening' && lateSampleIndex !== null && lateRadarLabel !== null) {
    const distToTargetKm = Number((lateDistToTargetKm ?? 0).toFixed(1));
    const targetName = defendedTarget?.name ?? 'target';
    verdict = {
      level: 'marginal',
      label: 'LATE HIT — INSIDE KEEP-OUT',
      summary: `${lateRadarLabel} intercepted ${distToTargetKm.toFixed(1)} km from ${targetName} — inside ${effectiveKeepOutKm} km keep-out ring.`,
      totalExposureSec,
      totalLockSec,
      longestContinuousLockSec,
      exposedDistancePct,
      firstDetectionSampleIndex,
      firstDetectionKm,
      firstDetectionTimeSec,
      firstDetectionPosition,
      firstDetectingRadarLabel,
      interceptSampleIndex: lateSampleIndex,
      interceptKm: lateKm,
      interceptTimeSec: lateTimeSec,
      interceptPosition: latePosition,
      interceptingRadarId: lateRadarId,
      interceptingRadarLabel: lateRadarLabel,
      interceptSlantRangeKm: lateSlantRangeKm,
      engagedViaDatalink: lateEngagedViaDatalink,
      cueingSensorLabel: lateCueingSensorLabel,
      peakSimultaneousLocks,
      interceptInsideKeepOut: true,
      interceptDistToTargetKm: distToTargetKm,
      effectiveKeepOutKm,
    };
  } else if (activeRun && activeRun.interceptorFlights.length > 0) {
    const lastFlight = activeRun.interceptorFlights[activeRun.interceptorFlights.length - 1]!;
    const nearMiss =
      lastFlight.outcome !== 'lost_lock' &&
      (lastFlight.cpaMeters <= 2500 ||
        (closestMarginalBatteryLabel !== null &&
          closestMarginalMarginSec >= -MARGINAL_THRESHOLD_SEC));
    const summary =
      lastFlight.outcome === 'lost_lock'
        ? `${lastFlight.batteryLabel} launched at T+${lastFlight.launchTimeSec.toFixed(0)}s — lost illumination behind terrain (missile went ballistic).`
        : lastFlight.outcome === 'fuel_exhausted'
          ? `${lastFlight.batteryLabel} launched at T+${lastFlight.launchTimeSec.toFixed(0)}s — interceptor energy exhausted before CPA (${Math.round(lastFlight.cpaMeters)} m).`
          : `${lastFlight.batteryLabel} launched at T+${lastFlight.launchTimeSec.toFixed(0)}s — missed target (CPA ${Math.round(lastFlight.cpaMeters)} m).`;

    verdict = {
      level: nearMiss ? 'marginal' : 'evaded',
      label: nearMiss ? 'MARGINAL' : 'LEAKER — MASKED BY TERRAIN',
      summary,
      totalExposureSec,
      totalLockSec,
      longestContinuousLockSec,
      exposedDistancePct,
      firstDetectionSampleIndex,
      firstDetectionKm,
      firstDetectionTimeSec,
      firstDetectionPosition,
      firstDetectingRadarLabel,
      interceptSampleIndex: null,
      interceptKm: null,
      interceptTimeSec: null,
      interceptPosition: null,
      interceptingRadarId: null,
      interceptingRadarLabel: lastFlight.batteryLabel,
      interceptSlantRangeKm: null,
      engagedViaDatalink: lastFlight.engagedViaDatalink,
      cueingSensorLabel: lastFlight.cueingSensorLabel,
      peakSimultaneousLocks,
    };
  } else if (
    closestMarginalBatteryLabel !== null &&
    closestMarginalMarginSec >= -MARGINAL_THRESHOLD_SEC
  ) {
    const shortfall = Math.abs(closestMarginalMarginSec);
    const rangeNote =
      closestMarginalRangeKm !== null ? ` at ${closestMarginalRangeKm.toFixed(1)} km` : '';
    const cueNote =
      closestMarginalRemote && closestMarginalCueingLabel
        ? ` (IACCS via ${closestMarginalCueingLabel})`
        : '';
    verdict = {
      level: 'marginal',
      label: 'MARGINAL',
      summary: `${closestMarginalBatteryLabel} achieved lock${rangeNote}${cueNote}, ${shortfall.toFixed(1)}s short of reaction + flyout threshold.`,
      totalExposureSec,
      totalLockSec,
      longestContinuousLockSec,
      exposedDistancePct,
      firstDetectionSampleIndex,
      firstDetectionKm,
      firstDetectionTimeSec,
      firstDetectionPosition,
      firstDetectingRadarLabel,
      interceptSampleIndex: null,
      interceptKm: null,
      interceptTimeSec: null,
      interceptPosition: null,
      interceptingRadarId: null,
      interceptingRadarLabel: closestMarginalBatteryLabel,
      interceptSlantRangeKm: closestMarginalRangeKm,
      engagedViaDatalink: closestMarginalRemote,
      cueingSensorLabel: closestMarginalCueingLabel,
      peakSimultaneousLocks,
    };
  } else {
    const summary =
      firstDetectionSampleIndex === null
        ? 'Threat remained masked below radar horizon and terrain along the entire flight path.'
        : longestContinuousLockSec > 0
          ? `Brief lock (${longestContinuousLockSec.toFixed(1)}s max) broken by terrain re-masking before intercept flyout completed.`
          : `Detected by ${firstDetectingRadarLabel ?? 'sensor'} (${totalExposureSec.toFixed(1)}s) with zero ground SAM fire-control lock.`;

    verdict = {
      level: 'evaded',
      label: 'LEAKER — MASKED BY TERRAIN',
      summary,
      totalExposureSec,
      totalLockSec,
      longestContinuousLockSec,
      exposedDistancePct,
      firstDetectionSampleIndex,
      firstDetectionKm,
      firstDetectionTimeSec,
      firstDetectionPosition,
      firstDetectingRadarLabel,
      interceptSampleIndex: null,
      interceptKm: null,
      interceptTimeSec: null,
      interceptPosition: null,
      interceptingRadarId: null,
      interceptingRadarLabel: null,
      interceptSlantRangeKm: null,
      engagedViaDatalink: false,
      cueingSensorLabel: null,
      peakSimultaneousLocks,
    };
  }

  const computeTimeMs = Math.round(
    (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startMs,
  );

  return {
    totalDistanceKm,
    totalDurationSec,
    samples,
    verdict,
    interceptorFlights: activeRun?.interceptorFlights ?? [],
    threatDestroyedTimeSec: activeRun?.threatDestroyedTimeSec ?? null,
    firstFirmTrackTimeSec: activeRun?.firstFirmTrackTimeSec ?? null,
    routeDemZoom: options?.routeDemZoom,
    flightProfile: getThreatFlightProfile(threat),
    ...(ballisticTraj
      ? {
          apogeeMetersMsl: ballisticTraj.apogeeMetersMsl,
          peakReentrySpeedMps: ballisticTraj.peakReentrySpeedMps,
        }
      : {}),
    computeTimeMs,
  };
}
