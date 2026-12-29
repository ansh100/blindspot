import { RADAR_PRESETS } from '../data/radarPresets';
import type {
  BmdCapability,
  FlightProfileType,
  GeoPoint,
  RadarSite,
  TargetProfile,
  ThreatProfile,
} from '../types';
import { RAD_TO_DEG } from './constants';
import { haversineDistanceMeters } from './radarMath';

export interface BallisticRouteNode {
  readonly distanceKm: number;
  readonly position: GeoPoint;
  readonly headingDeg: number;
}

export interface BallisticSamplePoint {
  readonly distanceKm: number;
  readonly position: GeoPoint;
  readonly headingDeg: number;
  readonly altitudeMsl: number;
  readonly speedMps: number;
  readonly pitchDeg: number;
  readonly phase: 'boost' | 'midcourse' | 'reentry';
  readonly timeSec: number;
}

export interface BallisticTrajectoryResult {
  readonly flightProfile: Exclude<FlightProfileType, 'aerodynamic'>;
  readonly apogeeMetersMsl: number;
  readonly peakReentrySpeedMps: number;
  readonly totalDurationSec: number;
  readonly samples: readonly BallisticSamplePoint[];
}

export interface TimeIndexedTrajectorySample {
  readonly relTimeSec: number;
  readonly position: GeoPoint;
  readonly headingDeg: number;
  readonly altitudeMsl: number;
}

export const BALLISTIC_APOGEE_SWEEP_KM: readonly number[] = [15, 25, 35, 50, 70, 95, 120, 150];

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function getThreatFlightProfile(threat?: ThreatProfile): FlightProfileType {
  return threat?.flightProfile ?? 'aerodynamic';
}

export function isBallisticThreat(threat?: ThreatProfile): boolean {
  const fp = getThreatFlightProfile(threat);
  return fp === 'ballistic' || fp === 'quasi_ballistic';
}

/**
 * Computes range-scaled apogee (meters above launch/target chord) for ballistic and
 * quasi-ballistic missiles, with a short-route guard (`R_km < 120 km`) so short test
 * corridors retain realistic launch/reentry pitch geometry.
 */
export function computeBallisticApogeeMeters(
  rangeKm: number,
  profile: FlightProfileType,
  apogeeOverrideMeters?: number,
): number {
  if (profile === 'aerodynamic') {
    return 0;
  }
  if (apogeeOverrideMeters !== undefined && Number.isFinite(apogeeOverrideMeters) && apogeeOverrideMeters > 0) {
    return clamp(apogeeOverrideMeters, 10_000, 200_000);
  }

  const safeRangeKm = Math.max(10, rangeKm);
  let apogeeKm: number;
  if (profile === 'ballistic') {
    apogeeKm = clamp(safeRangeKm * 0.42, 80, 160);
  } else {
    apogeeKm = clamp(safeRangeKm * 0.18, 35, 55);
  }

  // Short-route guard: keep arcs physically plausible on short (< 120 km) test routes
  if (safeRangeKm < 120) {
    apogeeKm = Math.min(apogeeKm, Math.max(18, safeRangeKm * 0.55));
  }

  return Math.round(apogeeKm * 1000);
}

/**
 * Evaluates instantaneous altitude (m MSL), speed (m/s), pitch angle (deg), and flight phase
 * at normalized range fraction `u` in `[0, 1]`.
 */
export function evaluateBallisticPoint(
  uRaw: number,
  rangeM: number,
  startElevM: number,
  endElevM: number,
  apogeeAboveChordM: number,
  peakReentryMps: number,
  profile: Exclude<FlightProfileType, 'aerodynamic'>,
): {
  readonly altitudeMsl: number;
  readonly speedMps: number;
  readonly pitchDeg: number;
  readonly phase: 'boost' | 'midcourse' | 'reentry';
} {
  const u = clamp(uRaw, 0, 1);
  const safeRangeM = Math.max(1000, rangeM);

  const altitudeShape = (x: number): number => {
    const base = startElevM + (endElevM - startElevM) * x;
    if (profile === 'ballistic') {
      // Smooth symmetric parabolic arc peaking at u = 0.50
      return base + apogeeAboveChordM * 4 * x * (1 - x);
    }
    // Depressed quasi-ballistic arc peaking earlier (~0.42) with an endo-atmospheric
    // maneuvering pull-up shelf below 20 km over u in [0.80, 0.94] before final terminal dive
    const mainArc = Math.pow(Math.max(0, x), 0.82) * Math.pow(Math.max(0, 1 - x), 1.15) * 4.18;
    const pullUpBump =
      x > 0.72 && x < 0.96
        ? Math.sin(((x - 0.72) / 0.24) * Math.PI) * Math.min(4500, apogeeAboveChordM * 0.12)
        : 0;
    return base + apogeeAboveChordM * mainArc + pullUpBump;
  };

  const alt = altitudeShape(u);
  const du = 0.002;
  const u0 = Math.max(0, u - du);
  const u1 = Math.min(1, u + du);
  const dAlt = altitudeShape(u1) - altitudeShape(u0);
  const dHoriz = Math.max(1, (u1 - u0) * safeRangeM);
  const pitchDeg = Math.atan2(dAlt, dHoriz) * RAD_TO_DEG;

  let phase: 'boost' | 'midcourse' | 'reentry';
  let speedFactor: number;
  if (u < 0.18) {
    phase = 'boost';
    // Rapid boost acceleration from launch pad to burnout velocity
    speedFactor = 0.18 + 0.70 * smoothstep(0, 0.18, u);
  } else if (u < 0.80) {
    phase = 'midcourse';
    // Gravity conservation: decelerates cleanly toward apogee (u=0.50) then accelerates on descent
    const midFrac = (u - 0.18) / 0.62; // [0, 1]
    const dip = Math.sin(midFrac * Math.PI); // 0 at ends, 1 at crest
    speedFactor = 0.88 + 0.07 * midFrac - 0.22 * dip;
  } else {
    phase = 'reentry';
    // Terminal Mach 5.5–8.5 dive (quasi-ballistic bleeds slight speed during 15G pull-up)
    const reFrac = (u - 0.80) / 0.20;
    if (profile === 'quasi_ballistic') {
      speedFactor = 0.95 + 0.05 * Math.sin(reFrac * Math.PI * 0.7) - 0.12 * smoothstep(0.55, 1.0, reFrac);
    } else {
      speedFactor = 0.95 + 0.05 * smoothstep(0, 0.65, reFrac) - 0.03 * smoothstep(0.85, 1.0, reFrac);
    }
  }

  return {
    altitudeMsl: Math.max(Math.min(startElevM, endElevM), alt),
    speedMps: Math.max(250, peakReentryMps * speedFactor),
    pitchDeg,
    phase,
  };
}

/**
 * Generates a full time-integrated ballistic or quasi-ballistic trajectory along `routePoints`.
 */
export function buildBallisticTrajectorySamples(
  routePoints: readonly BallisticRouteNode[],
  terrainElevsM: readonly number[],
  threat: ThreatProfile,
  apogeeOverrideMeters?: number,
): BallisticTrajectoryResult | null {
  const profile = getThreatFlightProfile(threat);
  if (profile === 'aerodynamic' || routePoints.length < 2) {
    return null;
  }

  const totalRangeKm = Math.max(0.1, routePoints[routePoints.length - 1]?.distanceKm ?? 0.1);
  const totalRangeM = totalRangeKm * 1000;
  const startElevM = Math.max(0, terrainElevsM[0] ?? 0);
  const endElevM = Math.max(0, terrainElevsM[terrainElevsM.length - 1] ?? 0);
  const apogeeAboveChordM = computeBallisticApogeeMeters(totalRangeKm, profile, apogeeOverrideMeters);
  const peakReentryMps = Math.max(400, (threat.speedKmh * 1000) / 3600);

  const samples: BallisticSamplePoint[] = [];
  let accumTimeSec = 0;
  let maxAltMsl = startElevM;
  let maxSpeedMps = 0;

  for (let i = 0; i < routePoints.length; i++) {
    const pt = routePoints[i]!;
    const u = clamp(pt.distanceKm / totalRangeKm, 0, 1);
    const ev = evaluateBallisticPoint(
      u,
      totalRangeM,
      startElevM,
      endElevM,
      apogeeAboveChordM,
      peakReentryMps,
      profile,
    );
    const terrainM = terrainElevsM[i] ?? 0;
    const altMsl = i === 0 ? startElevM : i === routePoints.length - 1 ? endElevM : Math.max(terrainM + 30, ev.altitudeMsl);

    if (i > 0) {
      const prev = samples[i - 1]!;
      const dHorizM = Math.max(0, haversineDistanceMeters(prev.position, pt.position));
      const dAltM = altMsl - prev.altitudeMsl;
      const d3dM = Math.hypot(dHorizM, dAltM);
      const avgSpeedMps = Math.max(200, (prev.speedMps + ev.speedMps) * 0.5);
      accumTimeSec += d3dM / avgSpeedMps;
    }

    if (altMsl > maxAltMsl) maxAltMsl = altMsl;
    if (ev.speedMps > maxSpeedMps) maxSpeedMps = ev.speedMps;

    samples.push({
      distanceKm: pt.distanceKm,
      position: pt.position,
      headingDeg: pt.headingDeg,
      altitudeMsl: altMsl,
      speedMps: ev.speedMps,
      pitchDeg: ev.pitchDeg,
      phase: ev.phase,
      timeSec: accumTimeSec,
    });
  }

  return {
    flightProfile: profile,
    apogeeMetersMsl: Math.round(maxAltMsl),
    peakReentrySpeedMps: Math.round(maxSpeedMps),
    totalDurationSec: accumTimeSec,
    samples,
  };
}

/**
 * Pure O(log N) time-indexed interpolation along variable-speed trajectory samples
 * so live playback markers synchronize 1:1 with 3D ENU SAM interceptor flyouts.
 */
export function sampleTrajectoryAtTime(
  samples: readonly TimeIndexedTrajectorySample[],
  relTimeSec: number,
): {
  readonly position: GeoPoint;
  readonly headingDeg: number;
  readonly altitudeMsl: number;
} | null {
  const n = samples.length;
  if (n === 0) return null;
  if (n === 1) {
    const s0 = samples[0]!;
    return {
      position: s0.position,
      headingDeg: s0.headingDeg,
      altitudeMsl: s0.altitudeMsl,
    };
  }

  const first = samples[0]!;
  const last = samples[n - 1]!;
  if (relTimeSec <= first.relTimeSec) {
    return {
      position: first.position,
      headingDeg: first.headingDeg,
      altitudeMsl: first.altitudeMsl,
    };
  }
  if (relTimeSec >= last.relTimeSec) {
    return {
      position: last.position,
      headingDeg: last.headingDeg,
      altitudeMsl: last.altitudeMsl,
    };
  }

  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if ((samples[mid]?.relTimeSec ?? 0) <= relTimeSec) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const a = samples[lo]!;
  const b = samples[hi]!;
  const span = Math.max(1e-6, b.relTimeSec - a.relTimeSec);
  const f = clamp((relTimeSec - a.relTimeSec) / span, 0, 1);

  return {
    position: {
      lat: a.position.lat + (b.position.lat - a.position.lat) * f,
      lng: a.position.lng + (b.position.lng - a.position.lng) * f,
    },
    headingDeg: f < 0.5 ? a.headingDeg : b.headingDeg,
    altitudeMsl: a.altitudeMsl + (b.altitudeMsl - a.altitudeMsl) * f,
  };
}

export function getRadarBmdCapability(radar: Pick<RadarSite, 'presetId' | 'bmdCapable'>): BmdCapability {
  return radar.bmdCapable ?? RADAR_PRESETS[radar.presetId].bmdCapable ?? 'none';
}

export function getRadarMinInterceptAltMeters(
  radar: Pick<RadarSite, 'presetId' | 'minInterceptAltMeters'>,
): number {
  return radar.minInterceptAltMeters ?? RADAR_PRESETS[radar.presetId].minInterceptAltMeters ?? 0;
}

export function isUpperTierBmdBattery(radar: Pick<RadarSite, 'presetId' | 'bmdCapable'>): boolean {
  const cap = getRadarBmdCapability(radar);
  return cap === 'upper_endo' || cap === 'upper_exo';
}

/**
 * Pure BMD engagement eligibility gate enforced identically across deterministic path
 * analysis, 3D engagement engine, salvo playback, and Monte Carlo:
 * - Enforces `minInterceptAltMeters <= targetAltMsl <= maxCeilingMeters`
 * - Blocks non-BMD SAMs (`bmdCapable === 'none'`) from engaging `ballistic` / `quasi_ballistic` threats
 * - Blocks upper-tier BMD kill vehicles (`minInterceptAltMeters >= 15 km`) from engaging low-altitude
 *   aerodynamic targets below their minimum altitude floor.
 */
export function canBatteryEngageThreatAtAlt(
  radar: RadarSite,
  threat: ThreatProfile,
  targetAltMsl: number,
): boolean {
  const preset = RADAR_PRESETS[radar.presetId];
  const minAltM = getRadarMinInterceptAltMeters(radar);
  const maxAltM = preset.maxCeilingMeters;

  if (targetAltMsl < minAltM || targetAltMsl > maxAltM) {
    return false;
  }

  const profile = getThreatFlightProfile(threat);
  if (profile === 'ballistic' || profile === 'quasi_ballistic') {
    const cap = getRadarBmdCapability(radar);
    return cap !== 'none';
  }

  return true;
}

/**
 * Resolves the effective viewshed target altitude for a radar site:
 * - For normal SAMs/sensors (`minInterceptAltMeters === 0`), returns `undefined` (use standard `TargetProfile`).
 * - For upper-tier BMD interceptors (`minInterceptAltMeters > 0`):
 *   - Against aerodynamic threats whose target altitude is below `minInterceptAltMeters`, returns `null`
 *     so THAAD/AD-2/HQ-19 do not paint misleading ground-level coverage against 50 m cruise missiles.
 *   - Against ballistic/quasi-ballistic threats, returns a representative in-envelope altitude
 *     (`Math.min(maxCeiling - 5000, Math.max(minFloor + 10_000, 45_000))`) so BMD coverage renders on the map.
 */
export function resolveEffectiveBmdViewshedAltMsl(
  radar: RadarSite,
  target: TargetProfile,
  threat?: ThreatProfile,
): number | null | undefined {
  const minAltM = getRadarMinInterceptAltMeters(radar);
  if (minAltM <= 0) {
    return undefined;
  }

  const maxAltM = RADAR_PRESETS[radar.presetId].maxCeilingMeters;
  if (isBallisticThreat(threat)) {
    return Math.min(Math.max(minAltM, maxAltM - 5_000), Math.max(minAltM + 10_000, 45_000));
  }

  // Aerodynamic threat: enforce minimum intercept altitude floor
  const approxAltM =
    target.altitudeReference === 'msl' ? target.altitudeMeters : target.altitudeMeters + 1000;
  if (approxAltM < minAltM) {
    return null;
  }
  return undefined;
}
