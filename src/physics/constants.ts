/** Mean spherical Earth radius in meters. */
export const EARTH_RADIUS_M = 6_371_000;

/** 4/3-Earth effective radius in meters accounting for standard atmospheric refraction. */
export const EFFECTIVE_EARTH_RADIUS_M = 8_495_000;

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
