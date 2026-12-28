import { S400_40V6M_MOUNT_M } from '../data/radarPresets';
import type {
  AtmospherePreset,
  GeoPoint,
  RadarBand,
  RadarSite,
  TargetProfile,
  ThreatProfile,
} from '../types/domain';
import {
  DEG_TO_RAD,
  DOPPLER_NOTCH_MAX_AGL_M,
  DOPPLER_NOTCH_MDV_MPS,
  DOPPLER_NOTCH_MIN_FACTOR,
  DOPPLER_NOTCH_MIN_TERRAIN_M,
  EARTH_RADIUS_M,
  EFFECTIVE_EARTH_RADIUS_M,
  MARITIME_DUCTING_EARTH_RADIUS_M,
  MAX_MERCATOR_LAT,
  RAD_TO_DEG,
  REFERENCE_RCS_M2,
} from './constants';

export interface AtmosphereParams {
  readonly preset: AtmospherePreset;
  readonly label: string;
  readonly shortLabel: string;
  readonly kFactor: number;
  readonly effectiveEarthRadiusM: number;
  readonly bandRangeFactor: Readonly<Record<RadarBand, number>>;
  readonly bandPkFactor: Readonly<Record<RadarBand, number>>;
}

const ATMOSPHERE_TABLE: Readonly<Record<AtmospherePreset, AtmosphereParams>> = {
  standard: {
    preset: 'standard',
    label: 'Standard 4/3-Earth',
    shortLabel: 'STD 4/3',
    kFactor: 4 / 3,
    effectiveEarthRadiusM: EFFECTIVE_EARTH_RADIUS_M,
    bandRangeFactor: { vhf: 1.0, s: 1.0, c: 1.0, x: 1.0 },
    bandPkFactor: { vhf: 1.0, s: 1.0, c: 1.0, x: 1.0 },
  },
  maritime_ducting: {
    preset: 'maritime_ducting',
    label: 'Maritime Ducting (k=2.0)',
    shortLabel: 'DUCTING k=2.0',
    kFactor: 2.0,
    effectiveEarthRadiusM: MARITIME_DUCTING_EARTH_RADIUS_M,
    bandRangeFactor: { vhf: 1.0, s: 1.0, c: 1.0, x: 1.0 },
    bandPkFactor: { vhf: 1.0, s: 1.0, c: 1.0, x: 1.0 },
  },
  monsoon_rain: {
    preset: 'monsoon_rain',
    label: 'Heavy Monsoon Rain',
    shortLabel: 'MONSOON RAIN',
    kFactor: 4 / 3,
    effectiveEarthRadiusM: EFFECTIVE_EARTH_RADIUS_M,
    bandRangeFactor: { vhf: 1.0, s: 0.97, c: 0.9, x: 0.78 },
    bandPkFactor: { vhf: 1.0, s: 1.0, c: 0.93, x: 0.93 },
  },
};

/**
 * Returns pure RF atmospheric propagation parameters for the active weather preset.
 */
export function getAtmosphereParams(atmosphere: AtmospherePreset = 'standard'): AtmosphereParams {
  return ATMOSPHERE_TABLE[atmosphere];
}

/**
 * Resolves the VHF resonance multiplier for static viewsheds & brochure envelopes
 * from the active TargetProfile (and optional ThreatProfile), keeping Myth vs. Reality
 * and VHF EWR coverage overlays 1:1 aligned.
 */
export function resolveVhfResonanceForTarget(
  target: TargetProfile,
  threat?: ThreatProfile,
): number {
  if (
    threat &&
    Math.abs(target.rcsM2 - threat.defaultRcsM2) <= Math.max(1e-4, threat.defaultRcsM2 * 0.15)
  ) {
    return Math.max(1, threat.vhfResonanceMultiplier);
  }
  if (target.rcsPresetId === 'stealth_jet' || target.rcsM2 <= 0.01) {
    return 25;
  }
  if (target.rcsPresetId === 'owa_drone' || target.rcsM2 <= 0.05) {
    return 1.5;
  }
  if (target.rcsPresetId === 'cruise_missile' || target.rcsM2 <= 0.25) {
    return 2.5;
  }
  return 1.2;
}

/**
 * Computes static effective radar detection range (km) for 2D viewsheds & brochure rings,
 * applying fourth-root RCS scaling, VHF stealth resonance (for VHF-band radars), and
 * atmospheric rain attenuation by radar frequency band.
 */
export function effectiveStaticRadarRangeKm(
  radar: RadarSite,
  target: TargetProfile,
  atmosphere: AtmospherePreset = 'standard',
  threat?: ThreatProfile,
): number {
  const vhfMult =
    radar.radarBand === 'vhf' ? resolveVhfResonanceForTarget(target, threat) : 1.0;
  const baseScaled = effectiveRangeKmForRcs(
    radar.refRangeKm,
    target.rcsM2 * vhfMult,
    radar.maxInstrumentalRangeKm,
  );
  const rainFactor = getAtmosphereParams(atmosphere).bandRangeFactor[radar.radarBand];
  return baseScaled * rainFactor;
}

/**
 * Computes exact aspect angle in degrees [0, 180] from target nose toward the radar
 * (0° = nose-on, 90° = beam/flank, 180° = tail-on) using geodesic initial bearing
 * from targetPoint to radarPoint.
 */
export function computeTargetAspectDeg(
  targetPoint: GeoPoint,
  targetHeadingDeg: number,
  radarPoint: GeoPoint,
): number {
  const bearingTargetToRadar = initialBearingDeg(targetPoint, radarPoint);
  return Math.abs(shortestAngularDifferenceDeg(bearingTargetToRadar, targetHeadingDeg));
}

/**
 * Smooth 3-zone aspect-dependent RCS (m²) using C¹-continuous cos²/sin² interpolation
 * across nose (0°), beam (90°), and tail (180°), plus VHF stealth resonance when `radarBand === 'vhf'`.
 */
export function computeEffectiveRcsM2(
  baseRcsM2: number,
  threat: ThreatProfile,
  radarBand: RadarBand,
  aspectDeg: number,
): number {
  if (!Number.isFinite(baseRcsM2) || baseRcsM2 <= 0) {
    return 0;
  }
  const clampedDeg = Math.min(180, Math.max(0, Number.isFinite(aspectDeg) ? aspectDeg : 0));
  const rad = clampedDeg * DEG_TO_RAD;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cosSq = cos * cos;
  const sinSq = sin * sin;

  const { nose, beam, tail } = threat.aspectRcs;
  const aspectMult = clampedDeg <= 90 ? nose * cosSq + beam * sinSq : tail * cosSq + beam * sinSq;
  const vhfMult = radarBand === 'vhf' ? Math.max(1, threat.vhfResonanceMultiplier) : 1.0;
  return baseRcsM2 * Math.max(0.1, aspectMult) * vhfMult;
}

/**
 * Computes peak possible effective detection range (km) across all target aspects (nose/beam/tail)
 * and VHF resonance for safe DEM tile prefetching along curved routes.
 */
export function computePeakEffectiveRangeKm(
  radar: RadarSite,
  baseRcsM2: number,
  threat: ThreatProfile,
  atmosphere: AtmospherePreset = 'standard',
): number {
  const peakAspectMult = Math.max(
    threat.aspectRcs.nose,
    threat.aspectRcs.beam,
    threat.aspectRcs.tail,
  );
  const vhfMult = radar.radarBand === 'vhf' ? Math.max(1, threat.vhfResonanceMultiplier) : 1.0;
  const scaled = effectiveRangeKmForRcs(
    radar.refRangeKm,
    baseRcsM2 * peakAspectMult * vhfMult,
    radar.maxInstrumentalRangeKm,
  );
  return scaled * getAtmosphereParams(atmosphere).bandRangeFactor[radar.radarBand];
}

/**
 * Tests whether a target falls inside a radar's maximum elevation angle (outside its
 * overhead cone of silence). AWACS (`maxElevationDeg >= 89.9`) has no overhead blind hole.
 */
export function isWithinElevationCone(
  targetAltMsl: number,
  radarAltMslValue: number,
  distanceMeters: number,
  maxElevationDeg: number,
  effectiveRadiusMeters: number = EFFECTIVE_EARTH_RADIUS_M,
): boolean {
  if (!Number.isFinite(maxElevationDeg) || maxElevationDeg >= 89.9) {
    return true;
  }
  if (distanceMeters < 1) {
    return targetAltMsl <= radarAltMslValue;
  }
  const angleRad = elevationAngleRad(
    targetAltMsl,
    radarAltMslValue,
    distanceMeters,
    effectiveRadiusMeters,
  );
  return angleRad <= maxElevationDeg * DEG_TO_RAD + 1e-9;
}

/**
 * Pulse-Doppler ground clutter notch degradation factor in [0.30, 1.0].
 * Applies only to non-VHF radars tracking low-altitude (< 1500 m AGL) targets over land
 * (> 5 m MSL) whose radial closing velocity falls below MDV (`25 m/s`, ~90 km/h).
 */
export function computeDopplerNotchFactor(
  radarBand: RadarBand,
  targetAglMeters: number,
  terrainElevationM: number,
  threatSpeedMps: number,
  aspectDeg: number,
): number {
  if (radarBand === 'vhf') {
    return 1.0;
  }
  if (
    !Number.isFinite(targetAglMeters) ||
    targetAglMeters >= DOPPLER_NOTCH_MAX_AGL_M ||
    !Number.isFinite(terrainElevationM) ||
    terrainElevationM <= DOPPLER_NOTCH_MIN_TERRAIN_M
  ) {
    return 1.0;
  }
  const rad = Math.min(180, Math.max(0, Number.isFinite(aspectDeg) ? aspectDeg : 0)) * DEG_TO_RAD;
  const vRadial = Math.abs(threatSpeedMps) * Math.abs(Math.cos(rad));
  if (vRadial >= DOPPLER_NOTCH_MDV_MPS) {
    return 1.0;
  }
  const ratio = Math.max(0, vRadial / DOPPLER_NOTCH_MDV_MPS);
  const smooth = 0.5 * (1 - Math.cos(Math.PI * ratio));
  return DOPPLER_NOTCH_MIN_FACTOR + (1 - DOPPLER_NOTCH_MIN_FACTOR) * smooth;
}

/** Nominal RF wavelength (meters) per radar band for ITU-R P.526 knife-edge diffraction. */
export const RADAR_BAND_WAVELENGTH_M: Readonly<Record<RadarBand, number>> = {
  vhf: 1.5,
  s: 0.1,
  c: 0.05,
  x: 0.03,
};

/**
 * ITU-R P.526 single knife-edge (Bullington) diffraction two-way radar range multiplier.
 * - `d1M` / `d2M`: distances (m) from radar to ridge and ridge to target (guarded `> 1 m`).
 * - `excessObstacleM`: ridge height (m) intruding above the direct RF line-of-sight chord.
 * - Early-exits to `0` for `nu > 2.5` (hard mountain shadow) to keep viewsheds fast.
 */
export function computeKnifeEdgeRangeFactor(
  excessObstacleM: number,
  d1M: number,
  d2M: number,
  radarBand: RadarBand,
): number {
  if (
    !Number.isFinite(excessObstacleM) ||
    !Number.isFinite(d1M) ||
    !Number.isFinite(d2M) ||
    d1M <= 1 ||
    d2M <= 1
  ) {
    return 0;
  }
  if (excessObstacleM <= 0) {
    return 1.0;
  }
  const lambda = RADAR_BAND_WAVELENGTH_M[radarBand];
  const nu = excessObstacleM * Math.sqrt((2 * (d1M + d2M)) / (lambda * d1M * d2M));
  if (!Number.isFinite(nu) || nu > 2.5) {
    return 0;
  }
  if (nu <= -0.78) {
    return 1.0;
  }
  const ldDb = 6.9 + 20 * Math.log10(Math.sqrt((nu - 0.1) ** 2 + 1) + nu - 0.1);
  if (!Number.isFinite(ldDb) || ldDb <= 0) {
    return 1.0;
  }
  return Math.min(1, Math.max(0, 10 ** (-ldDb / 20)));
}

/** Normalized Web Mercator coordinate in [0, 1] x [0, 1]. */
export interface MercatorPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * 4/3-Earth curvature drop in meters: delta_h = d^2 / (2 * R_eff)
 */
export function earthCurvatureDropMeters(
  distanceMeters: number,
  effectiveRadiusMeters: number = EFFECTIVE_EARTH_RADIUS_M,
): number {
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 0 || effectiveRadiusMeters <= 0) {
    return 0;
  }
  return (distanceMeters * distanceMeters) / (2 * effectiveRadiusMeters);
}

/**
 * Analytic 4/3-Earth smooth radar horizon distance in meters.
 * d = sqrt(2 * R_eff * h_r) + sqrt(2 * R_eff * h_t)
 */
export function radarHorizonMeters(
  radarHeightMeters: number,
  targetHeightMeters: number,
  effectiveRadiusMeters: number = EFFECTIVE_EARTH_RADIUS_M,
): number {
  if (effectiveRadiusMeters <= 0) {
    return 0;
  }
  const hr = Number.isFinite(radarHeightMeters) ? Math.max(0, radarHeightMeters) : 0;
  const ht = Number.isFinite(targetHeightMeters) ? Math.max(0, targetHeightMeters) : 0;
  return Math.sqrt(2 * effectiveRadiusMeters * hr) + Math.sqrt(2 * effectiveRadiusMeters * ht);
}

/**
 * Analytic 4/3-Earth smooth radar horizon distance in kilometers.
 * Approximates 4.12 * (sqrt(h_r) + sqrt(h_t)) km.
 */
export function radarHorizonKm(radarHeightMeters: number, targetHeightMeters: number): number {
  return radarHorizonMeters(radarHeightMeters, targetHeightMeters) / 1000;
}

/**
 * Fourth-root RCS radar range scaling relative to 1.0 m^2 reference:
 * R_eff = R_ref * (sigma / 1.0)^0.25, optionally capped at maxInstrumentalRangeKm.
 */
export function effectiveRangeKmForRcs(
  refRangeKm: number,
  targetRcsM2: number,
  maxInstrumentalRangeKm?: number,
): number {
  if (
    !Number.isFinite(refRangeKm) ||
    !Number.isFinite(targetRcsM2) ||
    refRangeKm <= 0 ||
    targetRcsM2 <= 0
  ) {
    return 0;
  }
  const scaled = refRangeKm * (targetRcsM2 / REFERENCE_RCS_M2) ** 0.25;
  if (
    maxInstrumentalRangeKm !== undefined &&
    Number.isFinite(maxInstrumentalRangeKm) &&
    maxInstrumentalRangeKm >= 0
  ) {
    return Math.min(scaled, maxInstrumentalRangeKm);
  }
  return scaled;
}

/**
 * Normalizes an angle in degrees into [0, 360), ensuring +0 rather than -0.
 */
export function normalizeDegrees(deg: number): number {
  if (!Number.isFinite(deg)) {
    return 0;
  }
  const normalized = deg % 360;
  if (normalized === 0) {
    return 0;
  }
  return normalized < 0 ? normalized + 360 : normalized;
}

/**
 * Signed shortest angular difference (azimuthA - azimuthB) in (-180, 180].
 */
export function shortestAngularDifferenceDeg(azimuthA: number, azimuthB: number): number {
  const diff = normalizeDegrees(azimuthA) - normalizeDegrees(azimuthB);
  let wrapped = diff;
  if (wrapped > 180) {
    wrapped -= 360;
  } else if (wrapped <= -180) {
    wrapped += 360;
  }
  return wrapped === 0 ? 0 : wrapped;
}

/**
 * Tests whether an azimuth falls within a directional radar sector centered at
 * centerAzimuthDeg with angular width sectorWidthDeg, wrapping cleanly across 0/360 north.
 */
export function isAzimuthInSector(
  azimuthDeg: number,
  centerAzimuthDeg: number,
  sectorWidthDeg: number,
  sectorEnabled = true,
): boolean {
  if (!sectorEnabled || sectorWidthDeg >= 360) {
    return true;
  }
  if (!Number.isFinite(sectorWidthDeg) || sectorWidthDeg <= 0) {
    return false;
  }
  const halfWidth = sectorWidthDeg / 2;
  return Math.abs(shortestAngularDifferenceDeg(azimuthDeg, centerAzimuthDeg)) <= halfWidth + 1e-9;
}

/**
 * Elevation angle (radians) from radar antenna to a point at distance d,
 * corrected for 4/3-Earth curvature drop.
 */
export function elevationAngleRad(
  pointAltitudeMsl: number,
  radarAltitudeMslValue: number,
  distanceMeters: number,
  effectiveRadiusMeters: number = EFFECTIVE_EARTH_RADIUS_M,
): number {
  const drop = earthCurvatureDropMeters(distanceMeters, effectiveRadiusMeters);
  return Math.atan2(pointAltitudeMsl - drop - radarAltitudeMslValue, distanceMeters);
}

/**
 * Returns effective antenna mount height in meters (applies S-400 40V6M 40 m mast toggle).
 */
export function effectiveRadarMountHeightMeters(radar: RadarSite): number {
  if (radar.mastExtended40V6M) {
    return Math.max(radar.mountHeightMeters, S400_40V6M_MOUNT_M);
  }
  return radar.mountHeightMeters;
}

/**
 * Resolves radar antenna altitude in meters MSL given the terrain elevation beneath the site.
 */
export function radarAltitudeMsl(radar: RadarSite, groundElevationM: number): number {
  if (radar.mountReference === 'msl') {
    return radar.mountHeightMeters;
  }
  return groundElevationM + effectiveRadarMountHeightMeters(radar);
}

/**
 * Resolves target altitude in meters MSL given the terrain elevation beneath the target.
 */
export function targetAltitudeMsl(target: TargetProfile, terrainElevationM: number): number {
  if (target.altitudeReference === 'msl') {
    return target.altitudeMeters;
  }
  return terrainElevationM + target.altitudeMeters;
}

function wrapLongitude(lng: number): number {
  const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  return wrapped === 0 ? 0 : wrapped;
}

/**
 * Great-circle destination point from origin along forward azimuth (degrees clockwise from North).
 */
export function destinationPoint(
  origin: GeoPoint,
  bearingDeg: number,
  distanceMeters: number,
): GeoPoint {
  if (!Number.isFinite(distanceMeters) || distanceMeters === 0) {
    return { lat: origin.lat, lng: origin.lng };
  }
  const angularDistance = distanceMeters / EARTH_RADIUS_M;
  const bearingRad = normalizeDegrees(bearingDeg) * DEG_TO_RAD;
  const lat1 = origin.lat * DEG_TO_RAD;
  const lng1 = origin.lng * DEG_TO_RAD;

  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);
  const sinAd = Math.sin(angularDistance);
  const cosAd = Math.cos(angularDistance);

  const sinLat2 = sinLat1 * cosAd + cosLat1 * sinAd * Math.cos(bearingRad);
  const lat2 = Math.asin(Math.min(1, Math.max(-1, sinLat2)));
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(bearingRad) * sinAd * cosLat1,
      cosAd - sinLat1 * Math.sin(lat2),
    );

  const latDeg = lat2 * RAD_TO_DEG;
  return {
    lat: latDeg === 0 ? 0 : latDeg,
    lng: wrapLongitude(lng2 * RAD_TO_DEG),
  };
}

/**
 * Great-circle haversine distance between two typed GeoPoints in meters.
 */
export function haversineDistanceMeters(from: GeoPoint, to: GeoPoint): number {
  const lat1 = from.lat * DEG_TO_RAD;
  const lat2 = to.lat * DEG_TO_RAD;
  const dLat = (to.lat - from.lat) * DEG_TO_RAD;
  const dLng = (to.lng - from.lng) * DEG_TO_RAD;

  const sinHalfLat = Math.sin(dLat / 2);
  const sinHalfLng = Math.sin(dLng / 2);
  const a =
    sinHalfLat * sinHalfLat +
    Math.cos(lat1) * Math.cos(lat2) * sinHalfLng * sinHalfLng;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_M * c;
}

/**
 * Initial forward azimuth (bearing) from `from` to `to` in degrees [0, 360).
 */
export function initialBearingDeg(from: GeoPoint, to: GeoPoint): number {
  const lat1 = from.lat * DEG_TO_RAD;
  const lat2 = to.lat * DEG_TO_RAD;
  const dLng = (to.lng - from.lng) * DEG_TO_RAD;

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return normalizeDegrees(Math.atan2(y, x) * RAD_TO_DEG);
}

/**
 * Projects a typed GeoPoint to normalized Web Mercator coordinates [0, 1] x [0, 1].
 */
export function geoToMercatorNormalized(point: GeoPoint): MercatorPoint {
  const latClamped = Math.min(MAX_MERCATOR_LAT, Math.max(-MAX_MERCATOR_LAT, point.lat));
  const lngWrapped = wrapLongitude(point.lng);
  const latRad = latClamped * DEG_TO_RAD;

  const x = (lngWrapped + 180) / 360;
  const y = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2;
  return {
    x: Math.min(1, Math.max(0, x)),
    y: Math.min(1, Math.max(0, y)),
  };
}

/**
 * Inverse-projects normalized Web Mercator coordinates [0, 1] x [0, 1] to a typed GeoPoint.
 */
export function mercatorNormalizedToGeo(mercator: MercatorPoint): GeoPoint {
  const lng = wrapLongitude(mercator.x * 360 - 180);
  const n = Math.PI - 2 * Math.PI * mercator.y;
  const latRaw = RAD_TO_DEG * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  const lat = Math.min(MAX_MERCATOR_LAT, Math.max(-MAX_MERCATOR_LAT, latRaw));
  return {
    lat: lat === 0 ? 0 : lat,
    lng,
  };
}
