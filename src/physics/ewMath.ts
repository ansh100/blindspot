import type {
  GeoPoint,
  RadarBand,
  RadarSite,
  StandoffJammer,
  ThreatProfile,
} from '../types/domain';
import { EFFECTIVE_EARTH_RADIUS_M } from './constants';
import {
  destinationPoint,
  haversineDistanceMeters,
  initialBearingDeg,
  isAzimuthInSector,
  shortestAngularDifferenceDeg,
} from './radarMath';
import type { ElevationSampler } from './terrarium';

export const DEFAULT_SOJ_ALTITUDE_MSL = 10_500;
export const DEFAULT_SOJ_POWER_KW = 100;
export const DEFAULT_SOJ_BEAMWIDTH_DEG = 35;
export const MIN_SOJ_POWER_KW = 25;
export const MAX_SOJ_POWER_KW = 250;

export const MAINLOBE_JAM_HALF_ANGLE_DEG = 12;
export const MAINLOBE_MIN_FACTOR = 0.32;
export const MAINLOBE_MAX_FACTOR = 0.58;
export const SIDELOBE_MIN_FACTOR = 0.7;
export const SIDELOBE_MAX_FACTOR = 0.88;

export const EMCON_AMBUSH_RANGE_FRAC = 0.65;
export const EMCON_WARMUP_SEC = 3.0;
export const EMCON_BLINK_DURATION_SEC = 45.0;
export const EMCON_BLINK_ARM_PK_MOD = 0.35;
export const BASE_SEAD_ARM_PK = 0.8;

/** Band ECCM jamming vulnerability weights (X/C fire-control > S-band > VHF EWR). */
export const BAND_EW_VULNERABILITY: Readonly<Record<RadarBand, number>> = {
  x: 1.15,
  c: 1.0,
  s: 0.78,
  vhf: 0.55,
};

/** Self-Protection Jamming (SPJ) range multiplier for manned aircraft by radar band. */
export const BAND_SPJ_RANGE_FACTOR: Readonly<Record<RadarBand, number>> = {
  x: 0.78,
  c: 0.8,
  s: 0.84,
  vhf: 1.0,
};

export interface RadarJammerProfile {
  readonly active: boolean;
  readonly shieldedByTerrain: boolean;
  readonly inJammerBeam: boolean;
  readonly bearingRadarToJammerDeg: number;
  readonly jamRangeKm: number;
  readonly mainlobeFactor: number;
  readonly sidelobeFactor: number;
}

const INACTIVE_JAMMER_PROFILE: RadarJammerProfile = {
  active: false,
  shieldedByTerrain: false,
  inJammerBeam: false,
  bearingRadarToJammerDeg: 0,
  jamRangeKm: 0,
  mainlobeFactor: 1.0,
  sidelobeFactor: 1.0,
};

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/**
 * Computes strictly monotonic normalized S/J burn-through range multiplier in:
 * - Mainlobe: `(0.32, 0.58)`
 * - Sidelobe: `(0.70, 0.88)`
 * Strictly decreasing in `jamPowerKw` and `BAND_EW_VULNERABILITY[radarBand]`,
 * and strictly increasing in `jamRangeKm` (never hits flat clamp plateaus).
 */
export function computeJammingRangeFactor(
  jamPowerKw: number,
  jamRangeKm: number,
  radarBand: RadarBand,
  lobe: 'mainlobe' | 'sidelobe',
): number {
  const safePower = clamp(Number.isFinite(jamPowerKw) ? jamPowerKw : DEFAULT_SOJ_POWER_KW, 10, 500);
  const safeRangeKm = Math.max(15, Number.isFinite(jamRangeKm) ? jamRangeKm : 120);
  const jNorm = (safePower / 100) * Math.pow(120 / safeRangeKm, 1.2);
  const eccmWeight = BAND_EW_VULNERABILITY[radarBand];
  const intensity = jNorm * eccmWeight;

  if (lobe === 'mainlobe') {
    const kMain = 1.1;
    const span = MAINLOBE_MAX_FACTOR - MAINLOBE_MIN_FACTOR;
    return clamp(MAINLOBE_MIN_FACTOR + span / (1 + kMain * intensity), MAINLOBE_MIN_FACTOR, MAINLOBE_MAX_FACTOR);
  }
  const kSide = 1.1;
  const span = SIDELOBE_MAX_FACTOR - SIDELOBE_MIN_FACTOR;
  return clamp(SIDELOBE_MIN_FACTOR + span / (1 + kSide * intensity), SIDELOBE_MIN_FACTOR, SIDELOBE_MAX_FACTOR);
}

/**
 * Checks RF line-of-sight between a standoff jammer and a victim radar across DEM terrain.
 * Mountain ridges shield valley radars from distant standoff jammers.
 */
export function hasJammerToRadarLos(
  jammer: StandoffJammer,
  radarPos: GeoPoint,
  radarAltMsl: number,
  sampleElevation: ElevationSampler,
  effectiveRfRadiusM: number = EFFECTIVE_EARTH_RADIUS_M,
): boolean {
  const distM = haversineDistanceMeters(jammer.position, radarPos);
  if (distM <= 500) {
    return true;
  }
  const bearing = initialBearingDeg(jammer.position, radarPos);
  const steps = Math.min(28, Math.max(12, Math.ceil(distM / 8000)));
  for (let i = 1; i < steps; i++) {
    const frac = i / steps;
    const d1 = distM * frac;
    const d2 = distM * (1 - frac);
    const probe = destinationPoint(jammer.position, bearing, d1);
    const terrainM = sampleElevation(probe);
    const bulgeM = (d1 * d2) / (2 * Math.max(1, effectiveRfRadiusM));
    const chordAltM = jammer.altitudeMsl + (radarAltMsl - jammer.altitudeMsl) * frac - bulgeM;
    if (terrainM > chordAltM) {
      return false;
    }
  }
  return true;
}

/**
 * Precomputes standoff jammer effects for a single victim radar site (beam cone check,
 * terrain shielding LOS check, and mainlobe vs. sidelobe burn-through range factors).
 */
export function evaluateJammerOnRadar(
  radar: RadarSite,
  radarAltMsl: number,
  jammer: StandoffJammer | null | undefined,
  sampleElevation: ElevationSampler,
  effectiveRfRadiusM: number = EFFECTIVE_EARTH_RADIUS_M,
): RadarJammerProfile {
  if (!jammer || !jammer.enabled) {
    return INACTIVE_JAMMER_PROFILE;
  }

  const distM = haversineDistanceMeters(jammer.position, radar.position);
  const jamRangeKm = distM / 1000;
  const bearingJammerToRadar = distM > 1 ? initialBearingDeg(jammer.position, radar.position) : jammer.azimuthDeg;
  const bearingRadarToJammerDeg = distM > 1 ? initialBearingDeg(radar.position, jammer.position) : 0;

  const inJammerBeam =
    distM <= 1 ||
    isAzimuthInSector(bearingJammerToRadar, jammer.azimuthDeg, jammer.beamWidthDeg, true);
  if (!inJammerBeam) {
    return {
      active: false,
      shieldedByTerrain: false,
      inJammerBeam: false,
      bearingRadarToJammerDeg,
      jamRangeKm,
      mainlobeFactor: 1.0,
      sidelobeFactor: 1.0,
    };
  }

  const hasLos = hasJammerToRadarLos(
    jammer,
    radar.position,
    radarAltMsl,
    sampleElevation,
    effectiveRfRadiusM,
  );
  if (!hasLos) {
    return {
      active: false,
      shieldedByTerrain: true,
      inJammerBeam: true,
      bearingRadarToJammerDeg,
      jamRangeKm,
      mainlobeFactor: 1.0,
      sidelobeFactor: 1.0,
    };
  }

  const mainlobeFactor = computeJammingRangeFactor(
    jammer.jamPowerKw,
    jamRangeKm,
    radar.radarBand,
    'mainlobe',
  );
  const sidelobeFactor = computeJammingRangeFactor(
    jammer.jamPowerKw,
    jamRangeKm,
    radar.radarBand,
    'sidelobe',
  );

  return {
    active: true,
    shieldedByTerrain: false,
    inJammerBeam: true,
    bearingRadarToJammerDeg,
    jamRangeKm,
    mainlobeFactor,
    sidelobeFactor,
  };
}

/**
 * Resolves the SOJ burn-through range factor along a specific radar look azimuth:
 * mainlobe (`±12°` around radar->jammer bearing) vs. sidelobe elsewhere.
 */
export function jammerRangeFactorForAzimuth(
  profile: RadarJammerProfile,
  radarToTargetAzimuthDeg: number,
): number {
  if (!profile.active) {
    return 1.0;
  }
  const diff = Math.abs(
    shortestAngularDifferenceDeg(radarToTargetAzimuthDeg, profile.bearingRadarToJammerDeg),
  );
  return diff <= MAINLOBE_JAM_HALF_ANGLE_DEG ? profile.mainlobeFactor : profile.sidelobeFactor;
}

/**
 * Self-Protection Jamming (SPJ) range multiplier: applies only to non-expendable manned
 * strike aircraft (`!threat.isExpendable`) and non-VHF fire-control bands (`~20%` range loss).
 */
export function computeSpjRangeFactor(
  threat: ThreatProfile | undefined,
  radarBand: RadarBand,
  spjEnabled: boolean,
): number {
  if (!spjEnabled || !threat || threat.isExpendable) {
    return 1.0;
  }
  return BAND_SPJ_RANGE_FACTOR[radarBand];
}
