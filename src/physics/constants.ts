/** Mean spherical Earth radius in meters. */
export const EARTH_RADIUS_M = 6_371_000;

/** 4/3-Earth effective radius in meters accounting for standard atmospheric refraction. */
export const EFFECTIVE_EARTH_RADIUS_M = 8_495_000;

/** k = 2.0 effective RF refraction radius in meters for maritime evaporation ducting. */
export const MARITIME_DUCTING_EARTH_RADIUS_M = 12_742_000;

/** Pulse-Doppler minimum detectable radial velocity (MDV) notch cutoff in m/s (90 km/h). */
export const DOPPLER_NOTCH_MDV_MPS = 25;

/** Maximum AGL altitude (meters) where overland Pulse-Doppler ground clutter notching applies. */
export const DOPPLER_NOTCH_MAX_AGL_M = 1500;

/** Minimum terrain elevation (meters MSL) treated as overland clutter (excludes open sea). */
export const DOPPLER_NOTCH_MIN_TERRAIN_M = 5;

/** Deepest beam-notch Pd multiplier at vRadial = 0 m/s. */
export const DOPPLER_NOTCH_MIN_FACTOR = 0.3;

/** Deterministic organic scan drop threshold in engagementEngine when deeply notched. */
export const DOPPLER_NOTCH_SCAN_DROP_THRESHOLD = 0.55;

/** Standard reference Radar Cross-Section (RCS) in square meters. */
export const REFERENCE_RCS_M2 = 1.0;

/** Tile dimension (width and height in pixels) for AWS Terrarium DEM tiles. */
export const TERRARIUM_TILE_SIZE = 256;

/** Terrarium elevation offset in meters. */
export const TERRARIUM_OFFSET_M = 32_768;

/** Maximum Web Mercator latitude in degrees. */
export const MAX_MERCATOR_LAT = 85.05112878;

export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

/** AWS Open Data Terrarium PNG tile URL template (CORS enabled). */
export const TERRARIUM_URL_TEMPLATE =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
