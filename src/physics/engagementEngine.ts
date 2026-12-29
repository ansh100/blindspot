import { RADAR_PRESETS } from '../data/radarPresets';
import type {
  AtmospherePreset,
  DefendedTarget,
  GeoPoint,
  InterceptorOutcome,
  InterceptorPhase,
  InterceptorTrackPoint,
  LaunchedInterceptor,
  PathSample,
  RadarSite,
  TargetProfile,
  ThreatProfile,
  TrackFile,
  TrackState,
} from '../types';
import {
  canBatteryEngageThreatAtAlt,
  getRadarBmdCapability,
  isBallisticThreat,
  isUpperTierBmdBattery,
} from './ballisticProfile';
import { canSamReceiveRemoteCue, evaluateIaccsConnectivity } from './c2Network';
import {
  canCuasEngageThreatAtRange,
  hasActiveCuasCoverageForRoute,
  resolveCuasTerminalPk,
  shouldLongRangeSamHoldFireForCuas,
} from './cuasMath';
import {
  DOPPLER_NOTCH_SCAN_DROP_THRESHOLD,
  EARTH_RADIUS_M,
  EFFECTIVE_EARTH_RADIUS_M,
} from './constants';
import { EMCON_AMBUSH_RANGE_FRAC, EMCON_WARMUP_SEC } from './ewMath';
import {
  computeDopplerNotchFactor,
  computeTargetAspectDeg,
  effectiveRangeKmForRcs,
  getAtmosphereParams,
  haversineDistanceMeters,
  initialBearingDeg,
  isAzimuthInSector,
  isWithinElevationCone,
  radarAltitudeMsl,
} from './radarMath';
import type { ElevationSampler } from './terrarium';

export const SCAN_REVISIT_SEC = 4.0;
export const TRACK_INIT_WINDOW = 3;
export const TRACK_INIT_HITS = 2;
export const TRACK_COAST_MAX_SEC = 12.0;
export const ILLUMINATION_COAST_SEC = 3.0;
export const BDA_DELAY_SEC = 2.5;
export const BDA_ERROR_RATE = 0.08;
export const BOOST_DURATION_SEC = 4.0;
export const PN_NAV_CONSTANT = 3.5;
export const MAX_LATERAL_G = 30;
export const GRAVITY_MPS2 = 9.80665;
export const MAX_LATERAL_ACCEL_MPS2 = MAX_LATERAL_G * GRAVITY_MPS2;
export const CPA_INTERCEPT_RADIUS_M = 150;
export const MIN_TERRAIN_CLEARANCE_M = 30;
export const LOFT_RANGE_THRESHOLD_M = 35_000;
export const MIN_INTERCEPTOR_SPEED_MPS = 240;
export const AIR_SCALE_HEIGHT_M = 8500;
export const ACTIVE_IACCS_HANDOFF_SEC = 2.0;
export const ACTIVE_IACCS_PK_MOD = 0.94;

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export interface EnuOrigin {
  readonly lat0Rad: number;
  readonly lng0Rad: number;
  readonly cosLat0: number;
}

export interface EnuVec {
  readonly e: number;
  readonly n: number;
  readonly u: number;
}

export function createEnuOrigin(center: GeoPoint): EnuOrigin {
  const lat0Rad = center.lat * DEG_TO_RAD;
  const lng0Rad = center.lng * DEG_TO_RAD;
  return {
    lat0Rad,
    lng0Rad,
    cosLat0: Math.max(0.05, Math.cos(lat0Rad)),
  };
}

function wrapDeltaRad(deltaRad: number): number {
  let d = deltaRad;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

/**
 * Converts a typed GeoPoint + MSL altitude into local tangent-plane ENU meters,
 * incorporating 4/3-Earth effective curvature drop directly into local Up (`u`).
 */
export function geoToEnu(origin: EnuOrigin, point: GeoPoint, altitudeMsl: number): EnuVec {
  const dLat = point.lat * DEG_TO_RAD - origin.lat0Rad;
  const dLng = wrapDeltaRad(point.lng * DEG_TO_RAD - origin.lng0Rad);
  const e = dLng * origin.cosLat0 * EARTH_RADIUS_M;
  const n = dLat * EARTH_RADIUS_M;
  const horizSq = e * e + n * n;
  const u = altitudeMsl - horizSq / (2 * EFFECTIVE_EARTH_RADIUS_M);
  return { e, n, u };
}

/**
 * Inverse transform from local tangent-plane ENU meters back to typed GeoPoint + MSL altitude.
 */
export function enuToGeo(
  origin: EnuOrigin,
  vec: EnuVec,
): { readonly position: GeoPoint; readonly altitudeMsl: number } {
  const lat = (origin.lat0Rad + vec.n / EARTH_RADIUS_M) * RAD_TO_DEG;
  const lngRaw = (origin.lng0Rad + vec.e / (origin.cosLat0 * EARTH_RADIUS_M)) * RAD_TO_DEG;
  const lng = ((((lngRaw + 180) % 360) + 360) % 360) - 180;
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const horizSq = vec.e * vec.e + vec.n * vec.n;
  const altitudeMsl = vec.u + horizSq / (2 * EFFECTIVE_EARTH_RADIUS_M);
  return {
    position: { lat: clampedLat, lng: lng === 0 ? 0 : lng },
    altitudeMsl,
  };
}

function vSub(a: EnuVec, b: EnuVec): EnuVec {
  return { e: a.e - b.e, n: a.n - b.n, u: a.u - b.u };
}

function vAdd(a: EnuVec, b: EnuVec): EnuVec {
  return { e: a.e + b.e, n: a.n + b.n, u: a.u + b.u };
}

function vScale(a: EnuVec, s: number): EnuVec {
  return { e: a.e * s, n: a.n * s, u: a.u * s };
}

function vDot(a: EnuVec, b: EnuVec): number {
  return a.e * b.e + a.n * b.n + a.u * b.u;
}

function vCross(a: EnuVec, b: EnuVec): EnuVec {
  return {
    e: a.n * b.u - a.u * b.n,
    n: a.u * b.e - a.e * b.u,
    u: a.e * b.n - a.n * b.e,
  };
}

function vLenSq(a: EnuVec): number {
  return a.e * a.e + a.n * a.n + a.u * a.u;
}

function vLen(a: EnuVec): number {
  return Math.sqrt(vLenSq(a));
}

function vNorm(a: EnuVec): EnuVec {
  const len = vLen(a);
  if (len <= 1e-9) {
    return { e: 0, n: 0, u: 1 };
  }
  return { e: a.e / len, n: a.n / len, u: a.u / len };
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export interface TargetKinematicState {
  readonly timeSec: number;
  readonly position: GeoPoint;
  readonly altitudeMsl: number;
  readonly terrainElevationM: number;
  readonly distanceKm: number;
  readonly enuPos: EnuVec;
  readonly enuVel: EnuVec;
  readonly sampleIndex: number;
}

export interface PrecomputedRouteKinematics {
  readonly origin: EnuOrigin;
  readonly samples: readonly PathSample[];
  readonly sampleEnu: readonly EnuVec[];
  readonly totalDurationSec: number;
  readonly totalDistanceKm: number;
}

export function precomputeRouteKinematics(
  samples: readonly PathSample[],
): PrecomputedRouteKinematics {
  const midSample = samples[Math.floor(samples.length / 2)] ?? samples[0];
  const origin = createEnuOrigin(midSample?.position ?? { lat: 0, lng: 0 });
  const sampleEnu: EnuVec[] = new Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s) {
      sampleEnu[i] = geoToEnu(origin, s.position, s.targetAltitudeMsl);
    } else {
      sampleEnu[i] = { e: 0, n: 0, u: 0 };
    }
  }
  const last = samples[samples.length - 1];
  return {
    origin,
    samples,
    sampleEnu,
    totalDurationSec: last?.timeSec ?? 0,
    totalDistanceKm: last?.distanceKm ?? 0,
  };
}

/**
 * Binary-searches and linearly interpolates target position, altitude, and ENU velocity at `tSec`.
 */
export function sampleTargetAtTime(
  kin: PrecomputedRouteKinematics,
  tSec: number,
): TargetKinematicState {
  const { samples, sampleEnu, totalDurationSec } = kin;
  const count = samples.length;
  if (count === 0) {
    return {
      timeSec: tSec,
      position: { lat: 0, lng: 0 },
      altitudeMsl: 0,
      terrainElevationM: 0,
      distanceKm: 0,
      enuPos: { e: 0, n: 0, u: 0 },
      enuVel: { e: 0, n: 0, u: 0 },
      sampleIndex: 0,
    };
  }
  if (count === 1 || totalDurationSec <= 0) {
    const s0 = samples[0]!;
    return {
      timeSec: tSec,
      position: s0.position,
      altitudeMsl: s0.targetAltitudeMsl,
      terrainElevationM: s0.terrainElevationM,
      distanceKm: s0.distanceKm,
      enuPos: sampleEnu[0]!,
      enuVel: { e: 0, n: 0, u: 0 },
      sampleIndex: 0,
    };
  }

  const clampedT = clamp(tSec, 0, totalDurationSec);
  let lo = 0;
  let hi = count - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if ((samples[mid]?.timeSec ?? 0) <= clampedT) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const a = samples[lo]!;
  const b = samples[hi]!;
  const ea = sampleEnu[lo]!;
  const eb = sampleEnu[hi]!;
  const dt = Math.max(1e-6, b.timeSec - a.timeSec);
  const frac = clamp((clampedT - a.timeSec) / dt, 0, 1);

  const enuPos: EnuVec = {
    e: ea.e + (eb.e - ea.e) * frac,
    n: ea.n + (eb.n - ea.n) * frac,
    u: ea.u + (eb.u - ea.u) * frac,
  };
  const enuVel: EnuVec = {
    e: (eb.e - ea.e) / dt,
    n: (eb.n - ea.n) / dt,
    u: (eb.u - ea.u) / dt,
  };

  return {
    timeSec: clampedT,
    position: {
      lat: a.position.lat + (b.position.lat - a.position.lat) * frac,
      lng: a.position.lng + (b.position.lng - a.position.lng) * frac,
    },
    altitudeMsl: a.targetAltitudeMsl + (b.targetAltitudeMsl - a.targetAltitudeMsl) * frac,
    terrainElevationM: a.terrainElevationM + (b.terrainElevationM - a.terrainElevationM) * frac,
    distanceKm: a.distanceKm + (b.distanceKm - a.distanceKm) * frac,
    enuPos,
    enuVel,
    sampleIndex: frac < 0.5 ? lo : hi,
  };
}

/**
 * Projects an interceptor's ENU position onto the closest route distance (km)
 * for accurate 2D Terrain + LOS cross-section plotting.
 */
function projectToRouteDistanceKm(kin: PrecomputedRouteKinematics, pos: EnuVec): number {
  const { samples, sampleEnu } = kin;
  const n = samples.length;
  if (n === 0) return 0;
  if (n === 1) return samples[0]?.distanceKm ?? 0;

  let bestIdx = 0;
  let bestDistSq = Number.POSITIVE_INFINITY;
  // Coarse stride search then local refine
  const stride = Math.max(1, Math.floor(n / 40));
  for (let i = 0; i < n; i += stride) {
    const p = sampleEnu[i]!;
    const de = pos.e - p.e;
    const dn = pos.n - p.n;
    const dSq = de * de + dn * dn;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }
  const start = Math.max(0, bestIdx - stride);
  const end = Math.min(n - 1, bestIdx + stride);
  for (let i = start; i <= end; i++) {
    const p = sampleEnu[i]!;
    const de = pos.e - p.e;
    const dn = pos.n - p.n;
    const dSq = de * de + dn * dn;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }
  return samples[bestIdx]?.distanceKm ?? 0;
}

/**
 * Checks terrain line-of-sight between a lofted ARH missile and the target along their
 * short terminal vector (using 4/3-Earth curvature drop).
 */
export function hasMissileSeekerLos(
  mslPos: GeoPoint,
  mslAltMsl: number,
  tgtPos: GeoPoint,
  tgtAltMsl: number,
  sampleElevation: ElevationSampler,
  effectiveRadiusMeters: number = EFFECTIVE_EARTH_RADIUS_M,
): boolean {
  const distM = haversineDistanceMeters(mslPos, tgtPos);
  if (distM <= 500) {
    return true;
  }
  const steps = Math.min(10, Math.max(4, Math.ceil(distM / 2000)));
  for (let i = 1; i < steps; i++) {
    const frac = i / steps;
    const probePos: GeoPoint = {
      lat: mslPos.lat + (tgtPos.lat - mslPos.lat) * frac,
      lng: mslPos.lng + (tgtPos.lng - mslPos.lng) * frac,
    };
    const terrainM = sampleElevation(probePos);
    const d1 = distM * frac;
    const d2 = distM * (1 - frac);
    // RF Earth bulge relative to straight chord between missile and target under active RF refraction
    const bulgeM = (d1 * d2) / (2 * effectiveRadiusMeters);
    const rayAltM = mslAltMsl + (tgtAltMsl - mslAltMsl) * frac - bulgeM;
    if (terrainM > rayAltM) {
      return false;
    }
  }
  return true;
}

/**
 * Computes the maneuvering No-Escape Zone (NEZ) terminal Pk multiplier based on
 * target sustained G capability, remaining missile speed vs. peak speed, and
 * engagement aspect (`aspectCos = dot(vMslDir, vTgtDir)` in `[-1, 1]`, where
 * `-1` is pure head-on and `+1` is pure tail-chase).
 *
 * - Low-G expendable missiles & drones (<= 2.5 G) incur no penalty (`1.0`).
 * - High-G fighters (7.5–9.0 G) near outer kinematic range (low terminal speed)
 *   or in tail-chase incur a realistic `0.55x–0.85x` NEZ maneuver penalty.
 */
export function computeManeuverNezFactor(
  targetMaxManeuverG: number,
  terminalSpeedMps: number,
  peakSpeedMps: number,
  aspectCos = -1.0,
): number {
  if (!Number.isFinite(targetMaxManeuverG) || targetMaxManeuverG <= 2.5) {
    return 1.0;
  }
  const gNorm = clamp((targetMaxManeuverG - 2.5) / (9.0 - 2.5), 0, 1);
  const energyRatio = clamp(terminalSpeedMps / Math.max(300, peakSpeedMps), 0.15, 1.0);
  const energyBleed = clamp((0.75 - energyRatio) / (0.75 - 0.3), 0, 1);
  const aspectSeverity = clamp((aspectCos + 1) / 2, 0, 1);

  const baseEvasion = 0.06;
  const energyPenalty = 0.24 * energyBleed;
  const aspectPenalty = 0.15 * aspectSeverity;
  const totalPenalty = gNorm * (baseEvasion + energyPenalty + aspectPenalty);
  return clamp(1 - totalPenalty, 0.55, 1.0);
}

/**
 * Computes terminal single-shot kill probability factoring terminal kinematic energy,
 * low-altitude clutter, supersonic target speed, target maneuvering NEZ penalty,
 * IACCS remote guidance modifier, and common-mode failure floor.
 */
export function computeTerminalPk(
  radar: RadarSite,
  terminalSpeedMps: number,
  targetAglMeters: number,
  threatSpeedKmh: number,
  engagedViaDatalink: boolean,
  targetMaxManeuverG = 1.5,
  aspectCos = -1.0,
  atmosphere: AtmospherePreset = 'standard',
  threat?: ThreatProfile,
): number {
  if (threat) {
    const cuasPk = resolveCuasTerminalPk(radar, threat);
    if (cuasPk !== null) {
      return cuasPk;
    }
  }
  const peakSpeed = Math.max(300, radar.missileSpeedMps);
  const energyRatio = terminalSpeedMps / peakSpeed;
  const energyFactor =
    energyRatio >= 0.55
      ? 1.0
      : clamp(
          0.55 + ((energyRatio - 0.22) / (0.55 - 0.22)) * 0.45,
          0.5,
          1.0,
        );

  let clutterFactor = 1.0;
  if (targetAglMeters < 60) {
    clutterFactor = 0.78;
  } else if (targetAglMeters < 150) {
    clutterFactor = 0.88;
  }

  const bmdCap = getRadarBmdCapability(radar);
  const upperBmd = bmdCap === 'upper_endo' || bmdCap === 'upper_exo';

  let speedFactor = 1.0;
  if (!upperBmd) {
    if (threatSpeedKmh >= 8000) {
      speedFactor = 0.66;
    } else if (threatSpeedKmh >= 5000) {
      speedFactor = 0.76;
    } else if (threatSpeedKmh >= 2500) {
      speedFactor = 0.8;
    } else if (threatSpeedKmh >= 1800) {
      speedFactor = 0.88;
    } else if (threatSpeedKmh >= 1200) {
      speedFactor = 0.94;
    }
  }

  // Upper-tier endo/exo kill vehicles intercept above aerodynamic pull-up altitudes (>= 20 km)
  const nezFactor =
    upperBmd && targetAglMeters >= 20_000
      ? 1.0
      : computeManeuverNezFactor(
          targetMaxManeuverG,
          terminalSpeedMps,
          peakSpeed,
          aspectCos,
        );
  const rainPkFactor = getAtmosphereParams(atmosphere).bandPkFactor[radar.radarBand];
  const iaccsFactor = engagedViaDatalink ? ACTIVE_IACCS_PK_MOD : 1.0;
  const maxPk = Math.max(0.05, 1 - clamp(radar.commonModeFailureRate, 0, 0.25));
  return clamp(
    radar.basePk *
      energyFactor *
      clutterFactor *
      speedFactor *
      nezFactor *
      rainPkFactor *
      iaccsFactor,
    0.05,
    maxPk,
  );
}

/**
 * Computes smooth detection probability per radar scan at normalized range ratio `r / R_eff`.
 */
export function computeScanPd(rangeRatio: number): number {
  if (rangeRatio <= 0.78) {
    return 0.96;
  }
  const t = clamp((rangeRatio - 0.78) / 0.22, 0, 1);
  return 0.96 - t * 0.46; // tapers smoothly from 0.96 to 0.50 at edge of RCS-scaled envelope
}

/**
 * Pure 3D Proportional Navigation lateral command acceleration:
 *   r = p_tgt - p_msl
 *   v_rel = v_tgt - v_msl
 *   omega = cross(r, v_rel) / max(1, dot(r, r))
 *   Vc = -dot(r, v_rel) / max(1, |r|)
 *   a_cmd = N * (max(Vc, |v_m|) / max(1, |v_m|)) * cross(omega, v_m)
 * Clamped to `maxLateralAccelMps2` (default 30 G). Strictly perpendicular to `v_m`.
 */
export function computePure3dPnAccel(
  pTgt: EnuVec,
  vTgt: EnuVec,
  pMsl: EnuVec,
  vMsl: EnuVec,
  navConstant: number = PN_NAV_CONSTANT,
  maxLateralAccelMps2: number = MAX_LATERAL_ACCEL_MPS2,
): { readonly accel: EnuVec; readonly closingSpeedMps: number; readonly rangeM: number } {
  const r = vSub(pTgt, pMsl);
  const rSq = Math.max(1, vLenSq(r));
  const rangeM = Math.sqrt(rSq);
  const vRel = vSub(vTgt, vMsl);
  const omega = vScale(vCross(r, vRel), 1 / rSq);
  const closingSpeedMps = -vDot(r, vRel) / Math.max(1, rangeM);
  const speedMsl = Math.max(1, vLen(vMsl));
  const gain = navConstant * (Math.max(closingSpeedMps, speedMsl) / speedMsl);
  const rawAccel = vScale(vCross(omega, vMsl), gain);
  const rawMag = vLen(rawAccel);
  const accel =
    rawMag > maxLateralAccelMps2
      ? vScale(rawAccel, maxLateralAccelMps2 / rawMag)
      : rawAccel;
  return { accel, closingSpeedMps, rangeM };
}

/**
 * Continuous analytic sub-step Closest Point of Approach (CPA) across tick `[t, t + dt]`:
 * prevents high-speed tick tunneling (e.g., Mach 5.5 Kusha-M3 vs. Mach 2.8 cruise missile).
 */
export function computeSegmentCpa(
  pTgt0: EnuVec,
  pMsl0: EnuVec,
  pTgt1: EnuVec,
  pMsl1: EnuVec,
  t0: number,
  dt: number,
): { readonly cpaMeters: number; readonly cpaTimeSec: number; readonly uStar: number } {
  const r0 = vSub(pTgt0, pMsl0);
  const r1 = vSub(pTgt1, pMsl1);
  const dr = vSub(r1, r0);
  const drDot = vDot(dr, dr);
  const uStar = drDot > 1e-6 ? clamp(-vDot(r0, dr) / drDot, 0, 1) : 0;
  const rCpa = vAdd(r0, vScale(dr, uStar));
  return {
    cpaMeters: vLen(rCpa),
    cpaTimeSec: t0 + uStar * dt,
    uStar,
  };
}

export interface FlyoutSimulationOptions {
  readonly interceptorId: string;
  readonly battery: RadarSite;
  readonly batteryGroundElevM: number;
  readonly launchTimeSec: number;
  readonly engagedViaDatalink: boolean;
  readonly cueingSensorLabel: string | null;
  readonly networkedIaccs: boolean;
  readonly threat: ThreatProfile;
  readonly kin: PrecomputedRouteKinematics;
  readonly sampleElevation: ElevationSampler;
  readonly atmosphere?: AtmospherePreset;
  readonly dtSec?: number;
  readonly recordTrack?: boolean;
}

export interface FlyoutSimulationResult {
  readonly flight: LaunchedInterceptor;
  readonly channelReleaseTimeSec: number;
  readonly interceptPosition: GeoPoint | null;
  readonly interceptAltitudeMsl: number | null;
  readonly interceptDistanceKm: number | null;
}

/**
 * Simulates a single launched SAM interceptor in 3D local ENU space from launch through
 * boost, optional lofting arc, Pure 3D PN homing, ARH Pitbull handover / TVM illumination
 * checks, and continuous analytic sub-step CPA endgame resolution.
 */
export function simulateInterceptorFlyout(
  options: FlyoutSimulationOptions,
): FlyoutSimulationResult {
  const {
    interceptorId,
    battery,
    batteryGroundElevM,
    launchTimeSec,
    engagedViaDatalink,
    cueingSensorLabel,
    networkedIaccs,
    threat,
    kin,
    sampleElevation,
  } = options;
  const ballisticThreat = isBallisticThreat(threat);
  const upperBmd = isUpperTierBmdBattery(battery);
  const baseDt = options.dtSec ?? (ballisticThreat ? 0.25 : 0.5);
  const boostDurationSec = upperBmd ? 8.0 : BOOST_DURATION_SEC;
  const recordTrack = options.recordTrack ?? true;
  const atmosphere = options.atmosphere ?? 'standard';
  const atm = getAtmosphereParams(atmosphere);

  const preset = RADAR_PRESETS[battery.presetId];
  const peakSpeed = Math.max(300, battery.missileSpeedMps);
  const maxCeilingM = preset.maxCeilingMeters;
  const activeSeekerRangeM =
    battery.guidanceType === 'active_arh' ? Math.max(0, battery.activeSeekerRangeKm) * 1000 : 0;
  const engagementRangeM = Math.max(1000, battery.engagementRangeKm * 1000);

  const launchAltMsl = batteryGroundElevM + Math.max(2, battery.mountHeightMeters);
  let pMsl = geoToEnu(kin.origin, battery.position, launchAltMsl);
  const initTgt = sampleTargetAtTime(kin, launchTimeSec);
  const launchRangeM = Math.max(100, vLen(vSub(initTgt.enuPos, pMsl)));

  // Only loft against low/medium-altitude aerodynamic targets; climb directly toward high-altitude BMD arcs
  const shouldLoft = launchRangeM > LOFT_RANGE_THRESHOLD_M && initTgt.altitudeMsl < 15_000;
  const loftApexAltMsl = shouldLoft
    ? Math.min(maxCeilingM, Math.max(initTgt.altitudeMsl + 2500, 0.14 * launchRangeM))
    : initTgt.altitudeMsl + 600;
  const loftReleaseRangeM = Math.max(20_000, 0.35 * launchRangeM);

  // Initial velocity vector aimed toward intercept lead (accounting for target closing speed)
  // or midway loft apex for long shots (>35 km) so the missile climbs into low-drag stratospheric air.
  const initToTgt = vSub(initTgt.enuPos, pMsl);
  const initRadialClosing = -vDot(initToTgt, initTgt.enuVel) / Math.max(1, launchRangeM);
  const initClosingSpeed = Math.max(
    peakSpeed * 0.55,
    peakSpeed * 0.72 + Math.max(0, initRadialClosing),
  );
  const initEstTgo = clamp(launchRangeM / initClosingSpeed, 0.5, ballisticThreat ? 65 : 35);
  const initLead = vAdd(initTgt.enuPos, vScale(initTgt.enuVel, initEstTgo));
  const initAim: EnuVec = shouldLoft
    ? {
        e: pMsl.e + (initLead.e - pMsl.e) * 0.42,
        n: pMsl.n + (initLead.n - pMsl.n) * 0.42,
        u: Math.max(initLead.u, loftApexAltMsl),
      }
    : { e: initLead.e, n: initLead.n, u: Math.max(initLead.u, pMsl.u + 800) };

  let speed = peakSpeed * 0.22;
  let vDir = vNorm(vSub(initAim, pMsl));
  let vMsl = vScale(vDir, speed);

  const effective3dReachM = upperBmd
    ? Math.hypot(engagementRangeM, maxCeilingM)
    : engagementRangeM;
  const maxFlightSec = Math.max(40, (effective3dReachM * 1.48) / (peakSpeed * 0.58));
  let t = launchTimeSec;
  let phase: InterceptorPhase = 'boost';
  let pitbullTimeSec: number | null = null;
  let channelReleaseTimeSec: number | null = null;
  let outcome: InterceptorOutcome = 'fuel_exhausted';
  let minCpaMeters = launchRangeM;
  let finalEndTimeSec = launchTimeSec;
  let finalSpeedMps = speed;
  let finalPk = 0;
  let interceptPosition: GeoPoint | null = null;
  let interceptAltitudeMsl: number | null = null;
  let interceptDistanceKm: number | null = null;
  let illumLostSec = 0;
  let secondPulseRemainingSec = battery.dualPulse ? 3.5 : 0;
  let secondPulseActive = false;
  let prevRangeM = launchRangeM;
  let lastRecordedTime = -999;

  const track: InterceptorTrackPoint[] = [];
  const pushTrackPoint = (
    ptTime: number,
    ptPos: GeoPoint,
    ptAltMsl: number,
    ptEnu: EnuVec,
    ptSpeed: number,
    ptPhase: InterceptorPhase,
    force = false,
  ): void => {
    if (!recordTrack) return;
    if (!force && ptTime - lastRecordedTime < 0.95) {
      return;
    }
    lastRecordedTime = ptTime;
    track.push({
      timeSec: Number(ptTime.toFixed(2)),
      position: ptPos,
      altitudeMsl: Math.round(ptAltMsl),
      routeDistanceKm: Number(projectToRouteDistanceKm(kin, ptEnu).toFixed(2)),
      speedMps: Math.round(ptSpeed),
      phase: ptPhase,
    });
  };

  pushTrackPoint(t, battery.position, launchAltMsl, pMsl, speed, 'boost', true);

  const hasBatteryIllumination = (sampleIdx: number): boolean => {
    const sample = kin.samples[sampleIdx];
    if (!sample) return false;
    if (sample.detectingRadarIds.includes(battery.id)) {
      return true;
    }
    if (networkedIaccs && sample.detectingRadarIds.length > 0) {
      return true;
    }
    return false;
  };

  while (t < kin.totalDurationSec + 0.001) {
    const flightTime = t - launchTimeSec;
    if (flightTime > maxFlightSec) {
      outcome = 'fuel_exhausted';
      finalEndTimeSec = t;
      break;
    }

    const tgt0 = sampleTargetAtTime(kin, t);
    const curRangeM = vLen(vSub(tgt0.enuPos, pMsl));
    // Refine sub-step during close terminal homing for crisp PN convergence (even at Mach 8+ closing speeds)
    const dt =
      ballisticThreat && curRangeM < 12_000
        ? Math.min(baseDt, 0.08)
        : curRangeM < 8000
          ? Math.min(baseDt, 0.125)
          : baseDt;
    const nextT = Math.min(kin.totalDurationSec, t + dt);
    const stepDt = nextT - t;
    if (stepDt <= 1e-6) {
      outcome = phase === 'ballistic_lost' ? 'lost_lock' : 'missed';
      finalEndTimeSec = t;
      break;
    }

    const geo0 = enuToGeo(kin.origin, pMsl);

    // 1. Check Pitbull active seeker handover vs ground illumination continuity
    if (phase !== 'terminal_active' && phase !== 'ballistic_lost') {
      if (
        battery.guidanceType === 'active_arh' &&
        activeSeekerRangeM > 0 &&
        flightTime >= 1.5 &&
        curRangeM <= activeSeekerRangeM
      ) {
        if (
          hasMissileSeekerLos(
            geo0.position,
            geo0.altitudeMsl,
            tgt0.position,
            tgt0.altitudeMsl,
            sampleElevation,
            atm.effectiveEarthRadiusM,
          )
        ) {
          phase = 'terminal_active';
          pitbullTimeSec = t;
          if (channelReleaseTimeSec === null) {
            channelReleaseTimeSec = t;
          }
          pushTrackPoint(t, geo0.position, geo0.altitudeMsl, pMsl, speed, 'terminal_active', true);
        }
      }

      if (phase !== 'terminal_active') {
        if (hasBatteryIllumination(tgt0.sampleIndex)) {
          illumLostSec = 0;
        } else {
          illumLostSec += stepDt;
          if (illumLostSec > ILLUMINATION_COAST_SEC) {
            phase = 'ballistic_lost';
            if (channelReleaseTimeSec === null) {
              channelReleaseTimeSec = t;
            }
            pushTrackPoint(t, geo0.position, geo0.altitudeMsl, pMsl, speed, 'ballistic_lost', true);
          }
        }
      }
    }

    // 2. Speed update: boost -> atmospheric-density drag + optional dual-pulse sustain
    if (flightTime < boostDurationSec) {
      const boostFrac = clamp((flightTime + stepDt) / boostDurationSec, 0, 1);
      speed = peakSpeed * (0.22 + 0.78 * boostFrac);
      if (phase === 'boost' && flightTime + stepDt >= boostDurationSec) {
        phase = 'midcourse_loft';
      }
    } else {
      const rhoRatio = Math.exp(-Math.max(0, geo0.altitudeMsl) / AIR_SCALE_HEIGHT_M);
      const dragCoeff = battery.dualPulse ? 0.000018 : 0.000028;
      const dragDecel = dragCoeff * speed * speed * rhoRatio;

      if (
        battery.dualPulse &&
        !secondPulseActive &&
        secondPulseRemainingSec > 0 &&
        phase !== 'ballistic_lost' &&
        (phase === 'terminal_active' || curRangeM <= Math.max(25_000, 0.35 * launchRangeM))
      ) {
        secondPulseActive = true;
      }

      let sustainAccel = 0;
      if (secondPulseActive && secondPulseRemainingSec > 0) {
        const burn = Math.min(stepDt, secondPulseRemainingSec);
        secondPulseRemainingSec -= burn;
        sustainAccel = 140 * (burn / stepDt);
      }

      speed = clamp(speed + (sustainAccel - dragDecel) * stepDt, 120, peakSpeed * 0.98);
      if (speed < MIN_INTERCEPTOR_SPEED_MPS) {
        outcome = phase === 'ballistic_lost' ? 'lost_lock' : 'fuel_exhausted';
        finalEndTimeSec = nextT;
        finalSpeedMps = speed;
        break;
      }
    }

    // 3. Guidance steering (strictly perpendicular to vMsl so speed curve is uncorrupted)
    let accelCmd: EnuVec = { e: 0, n: 0, u: 0 };
    if (phase === 'ballistic_lost') {
      // Unpowered ballistic gravity droop
      const gravPerp = vSub(
        { e: 0, n: 0, u: -GRAVITY_MPS2 },
        vScale(vDir, vDot({ e: 0, n: 0, u: -GRAVITY_MPS2 }, vDir)),
      );
      accelCmd = gravPerp;
    } else {
      const inLoftPhase =
        shouldLoft &&
        phase !== 'terminal_active' &&
        (flightTime <= boostDurationSec ||
          (curRangeM > loftReleaseRangeM && geo0.altitudeMsl < loftApexAltMsl * 0.92));

      if (inLoftPhase) {
        // Steer smoothly toward elevated midway loft apex so missile climbs into thin low-drag air
        const loftRadialClosing =
          -vDot(vSub(tgt0.enuPos, pMsl), tgt0.enuVel) / Math.max(1, curRangeM);
        const loftEstClosing = Math.max(300, speed + Math.max(0, loftRadialClosing));
        const estTgo = clamp(curRangeM / loftEstClosing, 1, 30);
        const predPos = vAdd(tgt0.enuPos, vScale(tgt0.enuVel, estTgo));
        const loftAim: EnuVec = {
          e: pMsl.e + (predPos.e - pMsl.e) * 0.45,
          n: pMsl.n + (predPos.n - pMsl.n) * 0.45,
          u: Math.max(predPos.u, loftApexAltMsl),
        };
        const desiredDir = vNorm(vSub(loftAim, pMsl));
        const turnVec = vSub(desiredDir, vScale(vDir, vDot(desiredDir, vDir)));
        const turnMag = vLen(turnVec);
        if (turnMag > 1e-6) {
          const cmdMag = Math.min(MAX_LATERAL_ACCEL_MPS2 * 0.75, (turnMag * speed) / 1.2);
          accelCmd = vScale(turnVec, cmdMag / turnMag);
        }
      } else {
        // Pure 3D PN homing: a_cmd = N * (max(Vc, |v_m|) / |v_m|) * cross(omega, v_m)
        const pn = computePure3dPnAccel(tgt0.enuPos, tgt0.enuVel, pMsl, vMsl);
        accelCmd = pn.accel;
      }
    }

    // Integrate velocity direction & position
    const steeredVel = vAdd(vMsl, vScale(accelCmd, stepDt));
    vDir = vNorm(steeredVel);
    const vMslNext = vScale(vDir, speed);
    const vAvg = vScale(vAdd(vMsl, vMslNext), 0.5);
    let pMslNext = vAdd(pMsl, vScale(vAvg, stepDt));

    // Clamp interceptor altitude to >= terrainM + 30 m
    const geo1Raw = enuToGeo(kin.origin, pMslNext);
    const terrain1 = sampleElevation(geo1Raw.position);
    const minAltMsl = terrain1 + MIN_TERRAIN_CLEARANCE_M;
    let clampedAltMsl = geo1Raw.altitudeMsl;
    if (clampedAltMsl < minAltMsl) {
      clampedAltMsl = minAltMsl;
      pMslNext = geoToEnu(kin.origin, geo1Raw.position, clampedAltMsl);
      if (vDir.u < 0) {
        vDir = vNorm({ e: vDir.e, n: vDir.n, u: 0.05 });
      }
    }

    // 4. Analytic Continuous Sub-Step CPA check (zero high-speed tick tunneling)
    const tgt1 = sampleTargetAtTime(kin, nextT);
    const segCpa = computeSegmentCpa(tgt0.enuPos, pMsl, tgt1.enuPos, pMslNext, t, stepDt);
    if (segCpa.cpaMeters < minCpaMeters) {
      minCpaMeters = segCpa.cpaMeters;
    }

    if (phase !== 'ballistic_lost' && segCpa.cpaMeters <= CPA_INTERCEPT_RADIUS_M) {
      outcome = 'hit';
      finalEndTimeSec = segCpa.cpaTimeSec;
      finalSpeedMps = speed;
      const cpaTgt = sampleTargetAtTime(kin, segCpa.cpaTimeSec);
      const tgtAglM = Math.max(0, cpaTgt.altitudeMsl - cpaTgt.terrainElevationM);
      const tgtSpeedMps = vLen(cpaTgt.enuVel);
      const aspectCos =
        tgtSpeedMps > 1
          ? clamp(vDot(vDir, vScale(cpaTgt.enuVel, 1 / tgtSpeedMps)), -1, 1)
          : -1;
      finalPk = computeTerminalPk(
        battery,
        speed,
        tgtAglM,
        threat.speedKmh,
        engagedViaDatalink,
        threat.maxManeuverG,
        aspectCos,
        atmosphere,
        threat,
      );
      const hitEnu = vAdd(pMsl, vScale(vSub(pMslNext, pMsl), segCpa.uStar));
      const hitGeo = enuToGeo(kin.origin, hitEnu);
      // Anchor interceptPosition strictly on the payload's route trajectory at CPA time
      // (within <= CPA_INTERCEPT_RADIUS_M of the missile) so bursts and trails meet cleanly on-route.
      interceptPosition = cpaTgt.position;
      interceptAltitudeMsl = cpaTgt.altitudeMsl;
      interceptDistanceKm = cpaTgt.distanceKm;
      pushTrackPoint(
        segCpa.cpaTimeSec,
        cpaTgt.position,
        hitGeo.altitudeMsl,
        cpaTgt.enuPos,
        speed,
        'impact',
        true,
      );
      break;
    }

    pMsl = pMslNext;
    vMsl = vScale(vDir, speed);
    t = nextT;
    finalEndTimeSec = t;
    finalSpeedMps = speed;

    const newRangeM = vLen(vSub(tgt1.enuPos, pMsl));
    pushTrackPoint(t, geo1Raw.position, clampedAltMsl, pMsl, speed, phase, false);

    // Stop cleanly once range begins opening after CPA inside terminal phase or ballistic loss
    if (
      flightTime > boostDurationSec + 1.5 &&
      newRangeM > prevRangeM + 20 &&
      (minCpaMeters < 4000 || phase === 'ballistic_lost' || segCpa.uStar < 1)
    ) {
      outcome = phase === 'ballistic_lost' ? 'lost_lock' : 'missed';
      pushTrackPoint(t, geo1Raw.position, clampedAltMsl, pMsl, speed, phase, true);
      break;
    }

    prevRangeM = newRangeM;
  }

  if (channelReleaseTimeSec === null) {
    channelReleaseTimeSec = finalEndTimeSec;
  }

  if (outcome !== 'hit') {
    const endGeo = enuToGeo(kin.origin, pMsl);
    pushTrackPoint(finalEndTimeSec, endGeo.position, endGeo.altitudeMsl, pMsl, finalSpeedMps, phase, true);
  }

  return {
    flight: {
      id: interceptorId,
      batteryId: battery.id,
      batteryLabel: battery.label,
      guidanceType: battery.guidanceType,
      engagedViaDatalink,
      cueingSensorLabel,
      launchTimeSec: Number(launchTimeSec.toFixed(2)),
      pitbullTimeSec: pitbullTimeSec !== null ? Number(pitbullTimeSec.toFixed(2)) : null,
      endTimeSec: Number(finalEndTimeSec.toFixed(2)),
      cpaMeters: Number(minCpaMeters.toFixed(1)),
      terminalSpeedMps: Math.round(finalSpeedMps),
      terminalPk: Number(finalPk.toFixed(3)),
      outcome,
      track,
    },
    channelReleaseTimeSec,
    interceptPosition,
    interceptAltitudeMsl,
    interceptDistanceKm,
  };
}

export interface DeterministicKillChainResult {
  readonly interceptorFlights: readonly LaunchedInterceptor[];
  readonly threatDestroyedTimeSec: number | null;
  readonly firstFirmTrackTimeSec: number | null;
  readonly winningFlight: FlyoutSimulationResult | null;
  readonly lateKeepOutFlight: FlyoutSimulationResult | null;
  readonly lateKeepOutDistKm: number | null;
  readonly finalTrackFile: TrackFile;
}

/**
 * Checks whether a ground SAM battery can initiate a launch at `tSec` given firm/coasting track.
 */
function canBatteryLaunchAtTime(
  battery: RadarSite,
  batteryAltMsl: number,
  tgt: TargetKinematicState,
  sample: PathSample,
  threat: ThreatProfile,
  networkedIaccs: boolean,
  hasExternalSensorCue: boolean,
  effectiveRfRadiusM: number,
): {
  readonly eligible: boolean;
  readonly engagedViaDatalink: boolean;
  readonly cueingLabel: string | null;
  readonly ambushPopup: boolean;
} {
  const preset = RADAR_PRESETS[battery.presetId];
  if (
    !battery.enabled ||
    preset.category === 'airborne' ||
    preset.category === 'ewr' ||
    preset.category === 'c2' ||
    battery.missileSpeedMps <= 0
  ) {
    return { eligible: false, engagedViaDatalink: false, cueingLabel: null, ambushPopup: false };
  }
  if (!canBatteryEngageThreatAtAlt(battery, threat, tgt.altitudeMsl)) {
    return { eligible: false, engagedViaDatalink: false, cueingLabel: null, ambushPopup: false };
  }
  const horizM = haversineDistanceMeters(battery.position, tgt.position);
  if (!canCuasEngageThreatAtRange(battery, threat, tgt.altitudeMsl, horizM)) {
    return { eligible: false, engagedViaDatalink: false, cueingLabel: null, ambushPopup: false };
  }
  const checkRangeM = isBallisticThreat(threat)
    ? Math.hypot(horizM, tgt.altitudeMsl - batteryAltMsl)
    : horizM;
  if (horizM < preset.minRangeKm * 1000 || checkRangeM > battery.engagementRangeKm * 1000) {
    return { eligible: false, engagedViaDatalink: false, cueingLabel: null, ambushPopup: false };
  }
  // Skynet-style EMCON Ambush: stay RF-silent while external EWR/AWACS holds track until <= 65% engagement range
  const ambushPopup = battery.emconMode === 'ambush' && networkedIaccs && hasExternalSensorCue;
  if (ambushPopup && horizM > EMCON_AMBUSH_RANGE_FRAC * battery.engagementRangeKm * 1000) {
    return { eligible: false, engagedViaDatalink: false, cueingLabel: null, ambushPopup: true };
  }
  if (
    !isWithinElevationCone(
      tgt.altitudeMsl,
      batteryAltMsl,
      horizM,
      battery.maxElevationDeg,
      effectiveRfRadiusM,
    )
  ) {
    return { eligible: false, engagedViaDatalink: false, cueingLabel: null, ambushPopup };
  }
  if (battery.sectorEnabled && horizM > 1) {
    const bearing = initialBearingDeg(battery.position, tgt.position);
    if (!isAzimuthInSector(bearing, battery.sectorAzimuthDeg, battery.sectorWidthDeg, true)) {
      return { eligible: false, engagedViaDatalink: false, cueingLabel: null, ambushPopup };
    }
  }

  const hasOrganic = sample.lockingRadarIds.includes(battery.id) && !sample.remoteLockingRadarIds.includes(battery.id);
  if (hasOrganic) {
    return { eligible: true, engagedViaDatalink: false, cueingLabel: null, ambushPopup };
  }
  if (networkedIaccs && sample.remoteLockingRadarIds.includes(battery.id)) {
    return {
      eligible: true,
      engagedViaDatalink: true,
      cueingLabel: sample.cueingSensorLabels[0] ?? null,
      ambushPopup,
    };
  }
  return { eligible: false, engagedViaDatalink: false, cueingLabel: null, ambushPopup };
}

/**
 * Runs the 100% deterministic single-strike Active Kill Chain for the Attack tab & 2D Profile:
 * - 4.0 s scan revisit, 2-of-3 firm track initiation, 12.0 s Kalman track coasting behind ridges
 * - TEWA battery selection respecting reaction time, IACCS +2 s handoff, channels & magazines
 * - Full 3D ENU interceptor launches (boost, loft, Pure 3D PN, ARH Pitbull handover, analytic CPA)
 * - Enforces exact `effectiveKeepOutKm` boundary so late inside-keep-out hits are flagged explicitly
 * - If a missile loses lock or misses, inner/subsequent batteries launch automatically!
 */
export function runDeterministicEngagement(
  samples: readonly PathSample[],
  radars: readonly RadarSite[],
  _target: TargetProfile,
  threat: ThreatProfile,
  sampleElevation: ElevationSampler,
  options?: {
    readonly networkedIaccs?: boolean;
    readonly defendedTarget?: DefendedTarget | null;
    readonly enforceKeepOut?: boolean;
    readonly effectiveKeepOutKm?: number;
    readonly atmosphere?: AtmospherePreset;
    readonly dtSec?: number;
  },
): DeterministicKillChainResult {
  const networkedIaccs = options?.networkedIaccs ?? false;
  const defendedTarget = options?.defendedTarget ?? null;
  const atmosphere = options?.atmosphere ?? 'standard';
  const atm = getAtmosphereParams(atmosphere);
  const effectiveKeepOutKm =
    options?.effectiveKeepOutKm !== undefined
      ? Math.max(0, options.effectiveKeepOutKm)
      : options?.enforceKeepOut && defendedTarget
        ? Math.max(0, defendedTarget.keepOutRadiusKm)
        : 0;
  const effectiveKeepOutM = effectiveKeepOutKm * 1000;
  const dtSec = options?.dtSec ?? (isBallisticThreat(threat) ? 0.25 : 0.5);
  const threatSpeedMps = Math.max(1, (threat.speedKmh * 1000) / 3600);

  const emptyTrack: TrackFile = {
    state: 'none',
    scanWindow: [],
    lastDetectedTimeSec: null,
    firmSinceSec: null,
    coastingSec: 0,
    primarySensorId: null,
    primarySensorLabel: null,
    estimatedPosition: null,
    estimatedAltMsl: 0,
  };

  if (samples.length < 2) {
    return {
      interceptorFlights: [],
      threatDestroyedTimeSec: null,
      firstFirmTrackTimeSec: null,
      winningFlight: null,
      lateKeepOutFlight: null,
      lateKeepOutDistKm: null,
      finalTrackFile: emptyTrack,
    };
  }

  const c2Connectivity = evaluateIaccsConnectivity(radars);
  const kin = precomputeRouteKinematics(samples);
  const samBatteries = radars.filter((r) => {
    const cat = RADAR_PRESETS[r.presetId].category;
    return r.enabled && cat !== 'airborne' && cat !== 'ewr' && cat !== 'c2' && r.missileSpeedMps > 0;
  });
  if (samBatteries.length === 0) {
    return {
      interceptorFlights: [],
      threatDestroyedTimeSec: null,
      firstFirmTrackTimeSec: null,
      winningFlight: null,
      lateKeepOutFlight: null,
      lateKeepOutDistKm: null,
      finalTrackFile: emptyTrack,
    };
  }

  const radarById = new Map<string, RadarSite>();
  const radarLabelById = new Map<string, string>();
  const groundElevById = new Map<string, number>();
  const antennaAltById = new Map<string, number>();
  const ammoById = new Map<string, number>();
  const channelsFreeById = new Map<string, number[]>();
  const nextLaunchAllowedById = new Map<string, number>();
  const activeEngageEndById = new Map<string, number>();

  for (const r of radars) {
    radarById.set(r.id, r);
    radarLabelById.set(r.id, r.label);
  }
  for (const b of samBatteries) {
    const gElev = sampleElevation(b.position);
    groundElevById.set(b.id, gElev);
    antennaAltById.set(b.id, radarAltitudeMsl(b, gElev));
    ammoById.set(b.id, Math.max(1, b.magazineSize));
    channelsFreeById.set(b.id, new Array<number>(Math.max(1, b.maxChannels)).fill(0));
    nextLaunchAllowedById.set(b.id, 0);
    activeEngageEndById.set(b.id, -1);
  }

  // Track file state
  let trackState: TrackState = 'none';
  const scanWindow: boolean[] = [];
  let lastDetectedTimeSec: number | null = null;
  let firmSinceSec: number | null = null;
  let firstFirmTrackTimeSec: number | null = null;
  let coastingSec = 0;
  let primarySensorId: string | null = null;
  let primarySensorLabel: string | null = null;
  let estimatedPosition: GeoPoint | null = null;
  let estimatedAltMsl = 0;

  // Deterministic scan-by-scan tracking + TEWA dispatch at 1.0 s decision cadence
  const flights: LaunchedInterceptor[] = [];
  let winningFlight: FlyoutSimulationResult | null = null;
  let lateKeepOutFlight: FlyoutSimulationResult | null = null;
  let lateKeepOutDistKm: number | null = null;
  let threatDestroyedTimeSec: number | null = null;
  let physicalImpactTimeSec: number | null = null;
  let nextScanTimeSec = 0;
  let flightSeq = 1;

  // Keep track of first time each battery had eligible engagement lock (for reaction time countdown)
  const batteryReadySince = new Map<string, number | null>();
  for (const b of samBatteries) {
    batteryReadySince.set(b.id, null);
  }

  const decisionStep = 1.0;
  for (let t = 0; t <= kin.totalDurationSec + 0.001; t += decisionStep) {
    if (physicalImpactTimeSec !== null && t >= physicalImpactTimeSec) {
      break;
    }

    const tgt = sampleTargetAtTime(kin, t);
    const sample = samples[tgt.sampleIndex];
    if (!sample) continue;

    // 1. Scan-by-scan tracking update every 4.0 s (or immediately on first detection)
    // Apply Pulse-Doppler ground-clutter notch: deeply notched organic radar scans (< 0.55)
    // count as missed scan hits unless a VHF EWR or non-notched sensor maintains track.
    const tgtAglM = Math.max(0, tgt.altitudeMsl - tgt.terrainElevationM);
    let cleanSensorId: string | null = null;
    for (const rid of sample.detectingRadarIds) {
      const rObj = radarById.get(rid);
      if (!rObj) continue;
      const aspectDeg = computeTargetAspectDeg(tgt.position, sample.headingDeg, rObj.position);
      const notchFactor = computeDopplerNotchFactor(
        rObj.radarBand,
        tgtAglM,
        tgt.terrainElevationM,
        threatSpeedMps,
        aspectDeg,
      );
      if (notchFactor >= DOPPLER_NOTCH_SCAN_DROP_THRESHOLD) {
        cleanSensorId = rid;
        break;
      }
    }
    const isDetectedNow = cleanSensorId !== null;
    if (t >= nextScanTimeSec - 1e-6 || (trackState === 'none' && isDetectedNow)) {
      nextScanTimeSec = t + SCAN_REVISIT_SEC;
      scanWindow.push(isDetectedNow);
      if (scanWindow.length > TRACK_INIT_WINDOW) {
        scanWindow.shift();
      }
      if (isDetectedNow) {
        lastDetectedTimeSec = t;
        coastingSec = 0;
        primarySensorId = cleanSensorId ?? primarySensorId;
        primarySensorLabel =
          (primarySensorId ? radarLabelById.get(primarySensorId) : null) ?? primarySensorLabel;
        estimatedPosition = tgt.position;
        estimatedAltMsl = tgt.altitudeMsl;

        const hitsInWindow = scanWindow.filter(Boolean).length;
        if (trackState === 'firm' || trackState === 'coasting' || hitsInWindow >= TRACK_INIT_HITS) {
          trackState = 'firm';
          if (firmSinceSec === null) {
            firmSinceSec = t;
          }
          if (firstFirmTrackTimeSec === null) {
            firstFirmTrackTimeSec = t;
          }
        } else {
          trackState = 'tentative';
        }
      }
    }

    // Track coasting between scans: preserve firm track up to 12 s behind narrow ridges
    if (!isDetectedNow && (trackState === 'firm' || trackState === 'coasting')) {
      coastingSec = lastDetectedTimeSec !== null ? t - lastDetectedTimeSec : TRACK_COAST_MAX_SEC + 1;
      if (coastingSec <= TRACK_COAST_MAX_SEC) {
        trackState = 'coasting';
      } else {
        trackState = 'dropped';
        firmSinceSec = null;
        scanWindow.length = 0;
        for (const b of samBatteries) {
          batteryReadySince.set(b.id, null);
        }
      }
    } else if (isDetectedNow && trackState === 'coasting') {
      trackState = 'firm';
      coastingSec = 0;
      lastDetectedTimeSec = t;
    }

    // Only engage while we hold a firm track (or actively coasting)
    if (trackState !== 'firm' && trackState !== 'coasting') {
      continue;
    }

    // 2. TEWA: Evaluate ready SAM batteries (outer-tier preferred first)
    const eligibleBatteries: {
      readonly battery: RadarSite;
      readonly engagedViaDatalink: boolean;
      readonly cueingLabel: string | null;
      readonly rangeM: number;
    }[] = [];

    const externalSensorIds = networkedIaccs
      ? sample.detectingRadarIds.filter((rid) => {
          const rObj = radarById.get(rid);
          if (!rObj) return false;
          const cat = RADAR_PRESETS[rObj.presetId].category;
          return cat === 'ewr' || cat === 'airborne';
        })
      : [];

    const routeHasCuas = hasActiveCuasCoverageForRoute(radars, samples, threat, ammoById);

    for (const battery of samBatteries) {
      if (shouldLongRangeSamHoldFireForCuas(battery, threat, routeHasCuas)) {
        continue;
      }
      const batteryLinkedIaccs =
        networkedIaccs &&
        canSamReceiveRemoteCue(c2Connectivity, battery.id, sample.detectingRadarIds);
      const batteryHasExternalCue =
        networkedIaccs &&
        canSamReceiveRemoteCue(c2Connectivity, battery.id, externalSensorIds);

      const check = canBatteryLaunchAtTime(
        battery,
        antennaAltById.get(battery.id) ?? 0,
        tgt,
        sample,
        threat,
        batteryLinkedIaccs,
        batteryHasExternalCue,
        atm.effectiveEarthRadiusM,
      );
      if (!check.eligible) {
        // Coasting tolerance: only reset battery readiness if track dropped or outside range
        if (trackState !== 'coasting' || check.ambushPopup) {
          batteryReadySince.set(battery.id, null);
        }
        continue;
      }

      const prevReady = batteryReadySince.get(battery.id);
      const readyAt = prevReady ?? t;
      batteryReadySince.set(battery.id, readyAt);

      const reqReaction =
        battery.reactionTimeSec +
        (check.engagedViaDatalink ? ACTIVE_IACCS_HANDOFF_SEC : 0) +
        (check.ambushPopup ? EMCON_WARMUP_SEC : 0);
      // Since 2-of-3 track init already took ~4s, allow firm track establishment to overlap reaction time
      const effectiveWait = Math.max(2.0, reqReaction - SCAN_REVISIT_SEC);
      if (t - readyAt < effectiveWait) {
        continue;
      }

      const ammo = ammoById.get(battery.id) ?? 0;
      if (ammo <= 0) continue;

      const nextAllowed = nextLaunchAllowedById.get(battery.id) ?? 0;
      if (t < nextAllowed) continue;

      const activeEnd = activeEngageEndById.get(battery.id) ?? -1;
      if (t < activeEnd) continue;

      const chFree = channelsFreeById.get(battery.id) ?? [];
      const freeSlot = chFree.findIndex((freeAt) => freeAt <= t);
      if (freeSlot < 0) continue;

      const rangeM = haversineDistanceMeters(battery.position, tgt.position);
      eligibleBatteries.push({
        battery,
        engagedViaDatalink: check.engagedViaDatalink,
        cueingLabel: check.cueingLabel,
        rangeM,
      });
    }

    if (eligibleBatteries.length === 0) {
      continue;
    }

    // Prefer longer-range tier first, then closest ready battery
    eligibleBatteries.sort(
      (a, b) => b.battery.engagementRangeKm - a.battery.engagementRangeKm || a.rangeM - b.rangeM,
    );

    // Avoid firing duplicate shots simultaneously if an earlier flight is already inbound and on track to hit
    const hasPendingHit =
      physicalImpactTimeSec !== null && t < physicalImpactTimeSec;
    if (hasPendingHit) {
      continue;
    }

    const chosen = eligibleBatteries[0]!;
    const b = chosen.battery;
    const chFree = channelsFreeById.get(b.id)!;
    const freeSlot = chFree.findIndex((freeAt) => freeAt <= t);

    const simRes = simulateInterceptorFlyout({
      interceptorId: `int-${flightSeq++}-${b.id}`,
      battery: b,
      batteryGroundElevM: groundElevById.get(b.id) ?? 0,
      launchTimeSec: t,
      engagedViaDatalink: chosen.engagedViaDatalink,
      cueingSensorLabel: chosen.cueingLabel,
      networkedIaccs,
      threat,
      kin,
      sampleElevation,
      atmosphere,
      dtSec,
      recordTrack: true,
    });

    ammoById.set(b.id, Math.max(0, (ammoById.get(b.id) ?? 1) - 1));
    if (freeSlot >= 0) {
      chFree[freeSlot] = simRes.channelReleaseTimeSec;
    }
    // BDA delay before this battery fires a follow-up round
    nextLaunchAllowedById.set(b.id, simRes.flight.endTimeSec + BDA_DELAY_SEC);
    activeEngageEndById.set(b.id, simRes.flight.endTimeSec + BDA_DELAY_SEC);

    flights.push(simRes.flight);

    if (simRes.flight.outcome === 'hit') {
      const distToTargetM =
        defendedTarget !== null && simRes.interceptPosition !== null
          ? haversineDistanceMeters(simRes.interceptPosition, defendedTarget.position)
          : null;
      const keepOutFail =
        effectiveKeepOutM > 0 &&
        distToTargetM !== null &&
        distToTargetM <= effectiveKeepOutM;

      if (
        physicalImpactTimeSec === null ||
        simRes.flight.endTimeSec < physicalImpactTimeSec
      ) {
        physicalImpactTimeSec = simRes.flight.endTimeSec;
      }

      if (!keepOutFail) {
        if (
          threatDestroyedTimeSec === null ||
          simRes.flight.endTimeSec < threatDestroyedTimeSec
        ) {
          threatDestroyedTimeSec = simRes.flight.endTimeSec;
          winningFlight = simRes;
        }
      } else if (
        lateKeepOutFlight === null ||
        simRes.flight.endTimeSec < lateKeepOutFlight.flight.endTimeSec
      ) {
        lateKeepOutFlight = simRes;
        lateKeepOutDistKm = distToTargetM !== null ? distToTargetM / 1000 : null;
      }
    }
  }

  return {
    interceptorFlights: flights,
    threatDestroyedTimeSec: threatDestroyedTimeSec ?? lateKeepOutFlight?.flight.endTimeSec ?? null,
    firstFirmTrackTimeSec,
    winningFlight,
    lateKeepOutFlight,
    lateKeepOutDistKm,
    finalTrackFile: {
      state: trackState,
      scanWindow: [...scanWindow],
      lastDetectedTimeSec,
      firmSinceSec,
      coastingSec,
      primarySensorId,
      primarySensorLabel,
      estimatedPosition,
      estimatedAltMsl,
    },
  };
}

/**
 * Helper to compute normalized range ratio `horiz / effectiveRangeM` for scan Pd.
 */
export function computeRadarRangeRatio(
  radar: RadarSite,
  targetRcsM2: number,
  horizDistM: number,
): number {
  const effRangeM = Math.max(
    1,
    effectiveRangeKmForRcs(radar.refRangeKm, targetRcsM2, radar.maxInstrumentalRangeKm) * 1000,
  );
  return clamp(horizDistM / effRangeM, 0, 1.5);
}
