export {
  DEFENSE_TEMPLATES,
  FACTION_DEFENSE_TEMPLATES,
  getDefaultDefenseTemplateForFaction,
  getDefenseTemplatesForFaction,
} from './defenseTemplates';
export type { DefenseTemplateSiteSpec, DefenseTemplateSpec } from './defenseTemplates';
export {
  HELP_TOPIC_IDS,
  HELP_TOPICS,
} from './helpContent';
export type { HelpTopic, HelpTopicId } from './helpContent';
export {
  DEFAULT_HOTSPOT,
  HOTSPOT_MAP,
  HOTSPOTS,
  isHotspotId,
  THEATER_REGION_LABELS,
  THEATER_REGION_ORDER,
} from './hotspots';
export {
  createRadarFromPreset,
  RADAR_PRESET_LIST,
  RADAR_PRESETS,
  S400_40V6M_MOUNT_M,
  S400_DEFAULT_MOUNT_M,
} from './radarPresets';
export { RCS_PRESET_MAP, RCS_PRESETS } from './rcsPresets';
export {
  buildAttackRouteToTarget,
  CAPPED_AUTO_ROUTE_KM,
  DEFAULT_DEFENDED_TARGET,
  DEFENDED_TARGET_CATALOG,
  DEFENDED_TARGET_MAP,
  findNearestOpposingOrigin,
  findNearestRegionalOrigin,
  findOpposingOriginsForTarget,
  MAX_AUTO_ROUTE_KM,
  TARGET_SECTOR_LABELS,
  TARGET_SECTOR_ORDER,
} from './targetCatalog';
export {
  DECOY_UNIT_COST_USD_K,
  THREAT_PRESET_LIST,
  THREAT_PRESETS,
} from './threatPresets';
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
