export {
  DEG_TO_RAD,
  DOPPLER_NOTCH_MAX_AGL_M,
  DOPPLER_NOTCH_MDV_MPS,
  DOPPLER_NOTCH_MIN_FACTOR,
  DOPPLER_NOTCH_MIN_TERRAIN_M,
  DOPPLER_NOTCH_SCAN_DROP_THRESHOLD,
  EARTH_RADIUS_M,
  EFFECTIVE_EARTH_RADIUS_M,
  MARITIME_DUCTING_EARTH_RADIUS_M,
  MAX_MERCATOR_LAT,
  RAD_TO_DEG,
  REFERENCE_RCS_M2,
  TERRARIUM_OFFSET_M,
  TERRARIUM_TILE_SIZE,
  TERRARIUM_URL_TEMPLATE,
} from './constants';

export {
  collect1DRouteStripTiles,
  createDemElevationSampler,
  createHybridDemElevationSampler,
  decodeTerrariumRgb,
  decodeTerrariumRgbaTile,
  geoToTileFractional,
  getTilesForBounds,
  hasTileCoverage,
  MAX_ROUTE_Z11_TILES,
  sampleDemBilinear,
  sampleTileBilinear,
  selectDemZoom,
  selectRouteStripZoom,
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
  ALL_OPERATOR_FACTIONS,
  FACTION_META,
  getAllowedPresetsForFaction,
  getDefaultOptimizerPresetForFaction,
  getFactionLabel,
  getLockedPresetsForFaction,
  getOptimizerPresetsForFaction,
  isPresetAllowedForFaction,
  isRadarCompatibleWithFaction,
} from './factions';
export type { FactionDisplayMeta } from './factions';

export {
  computeDopplerNotchFactor,
  computeEffectiveRcsM2,
  computeKnifeEdgeRangeFactor,
  computePeakEffectiveRangeKm,
  computeTargetAspectDeg,
  destinationPoint,
  earthCurvatureDropMeters,
  effectiveRadarMountHeightMeters,
  effectiveRangeKmForRcs,
  effectiveStaticRadarRangeKm,
  elevationAngleRad,
  geoToMercatorNormalized,
  getAtmosphereParams,
  haversineDistanceMeters,
  initialBearingDeg,
  isAzimuthInSector,
  isWithinElevationCone,
  mercatorNormalizedToGeo,
  normalizeDegrees,
  RADAR_BAND_WAVELENGTH_M,
  radarAltitudeMsl,
  radarHorizonKm,
  radarHorizonMeters,
  resolveVhfResonanceForTarget,
  shortestAngularDifferenceDeg,
  targetAltitudeMsl,
} from './radarMath';
export type { AtmosphereParams, MercatorPoint } from './radarMath';

export {
  C2_SEAD_MAX_PROXIMITY_KM,
  canSamReceiveRemoteCue,
  DEFAULT_C2_DATALINK_RANGE_KM,
  evaluateIaccsConnectivity,
  getC2DatalinkRangeKm,
  isC2Node,
} from './c2Network';
export type { C2DatalinkEdge, IaccsConnectivityResult } from './c2Network';

export {
  BAND_EW_VULNERABILITY,
  BAND_SPJ_RANGE_FACTOR,
  BASE_SEAD_ARM_PK,
  computeJammingRangeFactor,
  computeSpjRangeFactor,
  DEFAULT_SOJ_ALTITUDE_MSL,
  DEFAULT_SOJ_BEAMWIDTH_DEG,
  DEFAULT_SOJ_POWER_KW,
  EMCON_AMBUSH_RANGE_FRAC,
  EMCON_BLINK_ARM_PK_MOD,
  EMCON_BLINK_DURATION_SEC,
  EMCON_WARMUP_SEC,
  evaluateJammerOnRadar,
  hasJammerToRadarLos,
  jammerRangeFactorForAzimuth,
  MAINLOBE_JAM_HALF_ANGLE_DEG,
  MAINLOBE_MAX_FACTOR,
  MAINLOBE_MIN_FACTOR,
  MAX_SOJ_POWER_KW,
  MIN_SOJ_POWER_KW,
  SIDELOBE_MAX_FACTOR,
  SIDELOBE_MIN_FACTOR,
} from './ewMath';
export type { RadarJammerProfile } from './ewMath';

export {
  BALLISTIC_APOGEE_SWEEP_KM,
  buildBallisticTrajectorySamples,
  canBatteryEngageThreatAtAlt,
  computeBallisticApogeeMeters,
  evaluateBallisticPoint,
  getRadarBmdCapability,
  getRadarMinInterceptAltMeters,
  getThreatFlightProfile,
  isBallisticThreat,
  isUpperTierBmdBattery,
  resolveEffectiveBmdViewshedAltMsl,
  sampleTrajectoryAtTime,
} from './ballisticProfile';
export type {
  BallisticRouteNode,
  BallisticSamplePoint,
  BallisticTrajectoryResult,
  TimeIndexedTrajectorySample,
} from './ballisticProfile';

export {
  canCuasEngageThreatAtRange,
  CUAS_CRUISE_CIWS_PK,
  CUAS_CRUISE_MAX_RANGE_M,
  CUAS_DRONE_PK,
  CUAS_MAX_CEILING_M,
  hasActiveCuasCoverageForRoute,
  isCuasSoftKillBattery,
  LR_SAM_CONSERVATION_RANGE_KM,
  resolveCuasTerminalPk,
  shouldLongRangeSamHoldFireForCuas,
} from './cuasMath';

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
export type { BrochureEnvelope, BrochureRangeOptions, UndergroundMslHint } from './brochure';

export {
  analyzeAttackPath,
  computeRouteLengthMeters,
  evaluateRadarPointLos,
  IACCS_HANDOFF_LATENCY_SEC,
  IACCS_PK_MODIFIER,
  resolveEffectiveKeepOutKm,
  resolveKeepOutMode,
  sampleRouteWaypoints,
  TERMINAL_DEBRIS_KEEPOUT_KM,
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

export {
  DEFAULT_SALVO_CONFIG,
  MAX_SALVO_DECOYS,
  MAX_SALVO_PAYLOADS,
  runMultiPayloadPlayback,
} from './salvoPlayback';
export type { SalvoPlaybackOptions } from './salvoPlayback';

export {
  computeAbComparisonDelta,
  DEFAULT_SWEEP_ALTITUDES_M,
  DEFAULT_SWEEP_RCS_M2,
  DEFAULT_SWEEP_SALVO_SIZES,
  DEFAULT_SWEEP_TRIALS_PER_POINT,
  formatSweepAxisValue,
  getSweepAxisLabel,
  getSweepAxisValues,
  MAX_SWEEP_TRIALS_PER_POINT,
  MIN_SWEEP_TRIALS_PER_POINT,
  runSensitivitySweep,
} from './sensitivitySweep';
export type { SensitivitySweepOptions } from './sensitivitySweep';

export {
  computeVulnerabilityRose,
  DEFAULT_ROSE_CORRIDOR_KM,
  DEFAULT_ROSE_MAX_RAY_STEPS,
  DEFAULT_ROSE_RAY_STEP_M,
  DEFAULT_ROSE_SAMPLES,
  evaluateBearingCorridor,
  ROSE_BEARING_COUNT,
  ROSE_BEARING_STEP_DEG,
} from './vulnerabilityRose';
export type { VulnerabilityRoseOptions } from './vulnerabilityRose';

export {
  MIN_LAND_ELEVATION_M,
  optimizeGapFillerSites,
} from './siteOptimizer';
export type { SiteOptimizerOptions } from './siteOptimizer';

export {
  ACTIVE_IACCS_HANDOFF_SEC,
  ACTIVE_IACCS_PK_MOD,
  AIR_SCALE_HEIGHT_M,
  BDA_DELAY_SEC,
  BDA_ERROR_RATE,
  BOOST_DURATION_SEC,
  computeManeuverNezFactor,
  computePure3dPnAccel,
  computeRadarRangeRatio,
  computeScanPd,
  computeSegmentCpa,
  computeTerminalPk,
  CPA_INTERCEPT_RADIUS_M,
  createEnuOrigin,
  enuToGeo,
  geoToEnu,
  GRAVITY_MPS2,
  hasMissileSeekerLos,
  ILLUMINATION_COAST_SEC,
  LOFT_RANGE_THRESHOLD_M,
  MAX_LATERAL_ACCEL_MPS2,
  MAX_LATERAL_G,
  MIN_INTERCEPTOR_SPEED_MPS,
  MIN_TERRAIN_CLEARANCE_M,
  PN_NAV_CONSTANT,
  precomputeRouteKinematics,
  runDeterministicEngagement,
  sampleTargetAtTime,
  SCAN_REVISIT_SEC,
  simulateInterceptorFlyout,
  TRACK_COAST_MAX_SEC,
  TRACK_INIT_HITS,
  TRACK_INIT_WINDOW,
} from './engagementEngine';
export type {
  DeterministicKillChainResult,
  EnuOrigin,
  EnuVec,
  FlyoutSimulationOptions,
  FlyoutSimulationResult,
  PrecomputedRouteKinematics,
  TargetKinematicState,
} from './engagementEngine';
