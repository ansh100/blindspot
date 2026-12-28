export {
  DEFAULT_HOTSPOT,
  HOTSPOT_MAP,
  HOTSPOTS,
  isHotspotId,
} from './hotspots';
export {
  createRadarFromPreset,
  RADAR_PRESET_LIST,
  RADAR_PRESETS,
  S400_40V6M_MOUNT_M,
  S400_DEFAULT_MOUNT_M,
} from './radarPresets';
export { RCS_PRESET_MAP, RCS_PRESETS } from './rcsPresets';
export { THREAT_PRESET_LIST, THREAT_PRESETS } from './threatPresets';
export {
  clampAltitude,
  clampRcs,
  isValidGeoPoint,
  MAX_ALTITUDE_M,
  MAX_LAT,
  MAX_RCS_M2,
  MIN_ALTITUDE_M,
  MIN_LAT,
  MIN_RCS_M2,
  normalizeAzimuth,
  validateHotspotPreset,
  validateRadarPreset,
} from './validation';
