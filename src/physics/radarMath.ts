import { S400_40V6M_MOUNT_M } from '../data/radarPresets';
import type { GeoPoint, RadarSite, TargetProfile } from '../types/domain';
import {
  DEG_TO_RAD,
  EARTH_RADIUS_M,
  EFFECTIVE_EARTH_RADIUS_M,
  MAX_MERCATOR_LAT,
  RAD_TO_DEG,
  REFERENCE_RCS_M2,
} from './constants';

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
