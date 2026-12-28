export {
  DEG_TO_RAD,
  EARTH_RADIUS_M,
  EFFECTIVE_EARTH_RADIUS_M,
  MAX_MERCATOR_LAT,
  RAD_TO_DEG,
  REFERENCE_RCS_M2,
  TERRARIUM_OFFSET_M,
  TERRARIUM_TILE_SIZE,
  TERRARIUM_URL_TEMPLATE,
} from './constants';

export {
  createDemElevationSampler,
  decodeTerrariumRgb,
  decodeTerrariumRgbaTile,
  geoToTileFractional,
  getTilesForBounds,
  sampleDemBilinear,
  sampleTileBilinear,
  selectDemZoom,
  terrariumTileUrl,
  tileFractionalToGeo,
  tileKey,
} from './terrarium';
export type {
  DemTileSource,
  DemZoom,
  ElevationSampler,
  TileCoord,
  TileFractionalCoord,
} from './terrarium';

export {
  destinationPoint,
  earthCurvatureDropMeters,
  effectiveRadarMountHeightMeters,
  effectiveRangeKmForRcs,
  elevationAngleRad,
  geoToMercatorNormalized,
  haversineDistanceMeters,
  initialBearingDeg,
  isAzimuthInSector,
  mercatorNormalizedToGeo,
  normalizeDegrees,
  radarAltitudeMsl,
  radarHorizonKm,
  radarHorizonMeters,
  shortestAngularDifferenceDeg,
  targetAltitudeMsl,
} from './radarMath';
export type { MercatorPoint } from './radarMath';

export {
  colorForCoverageCount,
  compositeViewsheds,
  computeRadarPolarViewshed,
  computeUnionOverlayBounds,
  samplePolarViewshed,
  VIEWSHED_COLORS,
} from './viewshed';
export type {
  CompositeViewshedResult,
  OverlayBounds,
  PolarViewshedOptions,
  RadarPolarViewshed,
  RgbaColor,
} from './viewshed';

export {
  computeCoverageVsBrochurePct,
  evaluateUndergroundMslHint,
  generateBrochureEnvelope,
  theoreticalRadarBrochureAreaKm2,
} from './brochure';
export type { BrochureEnvelope, UndergroundMslHint } from './brochure';

export {
  analyzeAttackPath,
  computeRouteLengthMeters,
  evaluateRadarPointLos,
  sampleRouteWaypoints,
} from './intercept';
export type { PathAnalysisOptions, RouteSamplePoint } from './intercept';

export {
  computeDetectionProbability,
  computeDynamicPk,
  computeWilsonCi95,
  createMulberry32,
  runMonteCarloSimulation,
} from './monteCarlo';
export type { MonteCarloRunOptions } from './monteCarlo';
