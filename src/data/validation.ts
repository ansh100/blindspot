import type { GeoPoint, HotspotPreset, RadarPreset } from '../types';
import { RADAR_PRESETS } from './radarPresets';
import { THREAT_PRESETS } from './threatPresets';

export const MIN_LAT = -85.0511;
export const MAX_LAT = 85.0511;
export const MIN_ALTITUDE_M = 30;
export const MAX_ALTITUDE_M = 15000;
export const MIN_RCS_M2 = 0.0005;
export const MAX_RCS_M2 = 100;

export function isValidGeoPoint(point: GeoPoint): boolean {
  return (
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    point.lat >= MIN_LAT &&
    point.lat <= MAX_LAT &&
    point.lng >= -180 &&
    point.lng <= 180
  );
}

export function normalizeAzimuth(degrees: number): number {
  if (!Number.isFinite(degrees)) {
    return 0;
  }
  const normalized = degrees % 360;
  if (normalized === 0) {
    return 0;
  }
  return normalized < 0 ? normalized + 360 : normalized;
}

export function clampAltitude(meters: number): number {
  if (!Number.isFinite(meters)) {
    return MIN_ALTITUDE_M;
  }
  return Math.min(MAX_ALTITUDE_M, Math.max(MIN_ALTITUDE_M, meters));
}

export function clampRcs(rcsM2: number): number {
  if (!Number.isFinite(rcsM2)) {
    return 1.0;
  }
  return Math.min(MAX_RCS_M2, Math.max(MIN_RCS_M2, rcsM2));
}

export function validateRadarPreset(preset: RadarPreset): boolean {
  if (preset.category === 'c2') {
    return (
      preset.refRangeKm === 0 &&
      preset.engagementRangeKm === 0 &&
      (preset.datalinkRangeKm ?? 0) > 0 &&
      preset.defaultMountHeightMeters > 0
    );
  }
  return (
    preset.refRangeKm > 0 &&
    preset.maxInstrumentalRangeKm >= preset.refRangeKm &&
    preset.minRangeKm >= 0 &&
    preset.minRangeKm < preset.refRangeKm &&
    preset.maxCeilingMeters > 0 &&
    preset.defaultMountHeightMeters > 0 &&
    preset.defaultSectorWidthDeg >= 15 &&
    preset.defaultSectorWidthDeg <= 360 &&
    preset.missileSpeedMps >= 0 &&
    preset.reactionTimeSec >= 0
  );
}

export function validateHotspotPreset(hotspot: HotspotPreset): boolean {
  const [lng, lat] = hotspot.camera.center;
  if (!isValidGeoPoint({ lat, lng })) {
    return false;
  }
  if (
    !Number.isFinite(hotspot.camera.zoom) ||
    hotspot.camera.zoom < 1 ||
    hotspot.camera.zoom > 16
  ) {
    return false;
  }
  if (
    hotspot.defaultTarget.altitudeMeters < MIN_ALTITUDE_M ||
    hotspot.defaultTarget.altitudeMeters > MAX_ALTITUDE_M ||
    hotspot.defaultTarget.rcsM2 < MIN_RCS_M2 ||
    hotspot.defaultTarget.rcsM2 > MAX_RCS_M2
  ) {
    return false;
  }
  if (!(hotspot.defaultThreatId in THREAT_PRESETS)) {
    return false;
  }
  if (hotspot.radars.length === 0) {
    return false;
  }
  for (const radar of hotspot.radars) {
    if (!(radar.presetId in RADAR_PRESETS)) {
      return false;
    }
    const preset = RADAR_PRESETS[radar.presetId];
    if (!isValidGeoPoint(radar.position)) {
      return false;
    }
    if (preset.category === 'c2') {
      if ((radar.datalinkRangeKm ?? 0) <= 0 || radar.mountHeightMeters <= 0) {
        return false;
      }
      continue;
    }
    if (
      radar.refRangeKm <= 0 ||
      radar.maxInstrumentalRangeKm < radar.refRangeKm ||
      radar.mountHeightMeters <= 0 ||
      radar.sectorWidthDeg < 15 ||
      radar.sectorWidthDeg > 360 ||
      radar.sectorAzimuthDeg < 0 ||
      radar.sectorAzimuthDeg > 360
    ) {
      return false;
    }
  }
  if (hotspot.sampleWaypoints.length < 2) {
    return false;
  }
  for (const wp of hotspot.sampleWaypoints) {
    if (!isValidGeoPoint(wp)) {
      return false;
    }
  }
  return true;
}
