export interface GeoPoint {
  readonly lat: number; // [-85.0511, 85.0511]
  readonly lng: number; // [-180, 180]
}

/** MapLibre / GeoJSON coordinate order */
export type LngLatTuple = readonly [lng: number, lat: number];

/** 4 corners for MapLibre ImageSource: [NW, NE, SE, SW] */
export type OverlayCorners = readonly [LngLatTuple, LngLatTuple, LngLatTuple, LngLatTuple];

export type AltitudeReference = 'agl' | 'msl';

export type RadarBand = 'vhf' | 's' | 'c' | 'x';

export type AtmospherePreset = 'standard' | 'maritime_ducting' | 'monsoon_rain';

export type EmconMode = 'always_on' | 'ambush';

export type MapDisplayMode = 'full' | 'clean_labels' | 'cinematic';

export type ViewMode = 'strategic_overview' | 'tactical';

export type StrategicTier = 'strategic_bmd' | 'medium_sam' | 'shorad_cuas' | 'sensor_c2';

export type OperatorFaction = 'india' | 'pakistan' | 'china' | 'nato' | 'russia';

export type FlightProfileType = 'aerodynamic' | 'quasi_ballistic' | 'ballistic';

export type BmdCapability = 'none' | 'terminal' | 'upper_endo' | 'upper_exo';

export type TheaterRegion =
  | 'india_defense'
  | 'india_vs_pakistan'
  | 'india_vs_china'
  | 'global';

export interface StandoffJammer {
  readonly enabled: boolean;
  readonly position: GeoPoint;
  readonly altitudeMsl: number; // default 10500 m
  readonly jamPowerKw: number; // 25..250 kW (default 100)
  readonly azimuthDeg: number; // 0..359
  readonly beamWidthDeg: number; // 15..90 (default 35)
}

export interface AspectRcsMultipliers {
  readonly nose: number;
  readonly beam: number;
  readonly tail: number;
}

export interface AttackAxis {
  readonly id: string;
  readonly label: string;
  readonly waypoints: readonly GeoPoint[];
  readonly weaponSharePct?: number;
}

export type RadarPresetId =
  | 's400'
  | 'kusha_m1'
  | 'kusha_m2'
  | 'kusha_m3'
  | 'patriot_pac3'
  | 'sampt_ng'
  | 'nasams3'
  | 'barak_8'
  | 'spyder_mr'
  | 'akash_ng'
  | 'qrsam'
  | 'samar_shorad'
  | 'hq9p'
  | 'hq9be'
  | 'hq16fe'
  | 'ly80'
  | 'spada_2000'
  | 'fm90'
  | 'hq9b'
  | 'hq22'
  | 'hq16b'
  | 'hq17a'
  | 'cuas_ew_dome'
  | 'pantsir_shorad'
  | 'swordfish_lrtr'
  | 'bmd_ad1'
  | 'bmd_ad2'
  | 'an_tpy2'
  | 'thaad'
  | 'hq19'
  | 's500_bmd'
  | 'ewr_vhf'
  | 'awacs'
  | 'iaccs_c2'
  | 'custom';

export type RadarCategory =
  | 'long_sam'
  | 'medium_sam'
  | 'shorad'
  | 'ewr'
  | 'airborne'
  | 'c2'
  | 'custom';

export type GuidanceType = 'active_arh' | 'tvm' | 'sarh' | 'command';

export interface RadarPreset {
  readonly id: RadarPresetId;
  readonly name: string;
  readonly shortName: string;
  readonly category: RadarCategory;
  readonly operators: readonly OperatorFaction[];
  readonly refRangeKm: number; // Search detection range at 1.0 m² RCS
  readonly engagementRangeKm: number; // Kinematic SAM engagement envelope (0 for airborne sensors)
  readonly maxInstrumentalRangeKm: number;
  readonly minRangeKm: number;
  readonly maxCeilingMeters: number;
  readonly defaultMountHeightMeters: number;
  readonly mountReference: AltitudeReference; // 'agl' for ground SAMs, 'msl' for AWACS
  readonly supports40V6MMast: boolean; // True for S-400 (toggles 8 m <-> 40 m)
  readonly defaultSectorWidthDeg: number; // 360 for omni, 120 for Patriot PAC-3
  readonly supportsSectorRotation: boolean;
  readonly missileSpeedMps: number; // Used for intercept feasibility calculation
  readonly reactionTimeSec: number;
  readonly basePk: number; // Single-shot kill probability [0..1]
  readonly magazineSize: number; // Ready-to-fire interceptors
  readonly maxChannels: number; // Max simultaneous fire-control engagements
  readonly interceptorCostUsdK: number; // Unclassified nominal cost per round ($k USD)
  readonly guidanceType: GuidanceType; // ARH / TVM / SARH / Command guidance mode
  readonly activeSeekerRangeKm: number; // Pitbull handover range (km) for active_arh, else 0
  readonly dualPulse: boolean; // Dual-pulse motor reduces late-flight kinematic drag bleed
  readonly commonModeFailureRate: number; // Correlated salvo failure floor (0.05..0.08)
  readonly radarBand: RadarBand;
  readonly maxElevationDeg: number; // Overhead cone-of-silence ceiling (75..85 ground, 90 AWACS)
  readonly datalinkRangeKm?: number; // Explicit IACCS C2 datalink radius (280 km for iaccs_c2)
  readonly minInterceptAltMeters?: number; // Minimum intercept altitude floor (15–40 km for upper-tier BMD KVs)
  readonly bmdCapable?: BmdCapability; // BMD engagement tier ('none' | 'terminal' | 'upper_endo' | 'upper_exo')
  readonly isCuasSoftKill?: boolean; // Dedicated Counter-UAS / EW Soft-Kill & CIWS point-defense dome
}

export interface RadarSite {
  readonly id: string;
  readonly presetId: RadarPresetId;
  readonly label: string;
  readonly position: GeoPoint;
  readonly enabled: boolean;
  readonly refRangeKm: number;
  readonly engagementRangeKm: number;
  readonly maxInstrumentalRangeKm: number;
  readonly mountHeightMeters: number;
  readonly mountReference: AltitudeReference;
  readonly mastExtended40V6M: boolean; // S-400 40 m mast toggle
  readonly sectorEnabled: boolean; // e.g. Patriot 120° sector mode vs 360°
  readonly sectorWidthDeg: number; // 15..360
  readonly sectorAzimuthDeg: number; // 0..360 (clockwise from North)
  readonly missileSpeedMps: number;
  readonly reactionTimeSec: number;
  readonly basePk: number;
  readonly magazineSize: number;
  readonly maxChannels: number;
  readonly interceptorCostUsdK: number;
  readonly guidanceType: GuidanceType;
  readonly activeSeekerRangeKm: number;
  readonly dualPulse: boolean;
  readonly commonModeFailureRate: number;
  readonly radarBand: RadarBand;
  readonly maxElevationDeg: number;
  readonly emconMode: EmconMode;
  readonly datalinkRangeKm?: number;
  readonly minInterceptAltMeters?: number;
  readonly bmdCapable?: BmdCapability;
  readonly isCuasSoftKill?: boolean;
}

export type RcsPresetId =
  | 'stealth_jet'
  | 'owa_drone'
  | 'cruise_missile'
  | 'reference_1m2'
  | 'fighter_4_5'
  | 'custom';

export interface RcsPreset {
  readonly id: Exclude<RcsPresetId, 'custom'>;
  readonly name: string;
  readonly shortName: string;
  readonly rcsM2: number;
  readonly description: string;
}

export interface TargetProfile {
  readonly altitudeMeters: number; // 30..15000
  readonly altitudeReference: AltitudeReference; // 'agl' | 'msl'
  readonly rcsM2: number; // 0.0005..100 (reference = 1.0 m²)
  readonly rcsPresetId: RcsPresetId;
}

export type ThreatPresetId =
  | 'cruise_missile'
  | 'supersonic_cruise'
  | 'stealth_jet'
  | 'fighter_4_5'
  | 'owa_drone'
  | 'sead_arm'
  | 'srbm_quasi'
  | 'mrbm_ballistic';

export interface ThreatProfile {
  readonly id: ThreatPresetId;
  readonly name: string;
  readonly shortName: string;
  readonly speedKmh: number;
  readonly flightProfile?: FlightProfileType;
  readonly defaultRcsM2: number;
  readonly defaultRcsPresetId: RcsPresetId;
  readonly defaultAltitudeMeters: number;
  readonly defaultAltitudeReference: AltitudeReference;
  readonly unitCostUsdK: number;
  readonly isExpendable: boolean;
  readonly maxManeuverG: number;
  readonly aspectRcs: AspectRcsMultipliers;
  readonly vhfResonanceMultiplier: number;
  readonly description: string;
}

export type HotspotId =
  | 'ladakh'
  | 'arunachal'
  | 'western_sector'
  | 'karwar_coast'
  | 'delhi_ncr'
  | 'strike_sargodha'
  | 'strike_lhasa'
  | 'taiwan_strait'
  | 'eastern_europe'
  | 'black_sea'
  | 'persian_gulf';

export interface HotspotPreset {
  readonly id: HotspotId;
  readonly name: string;
  readonly shortName: string;
  readonly regionTag: string;
  readonly region: TheaterRegion;
  readonly defenderFaction: OperatorFaction;
  readonly defaultDefendedTargetId?: string;
  readonly defaultAtmosphere?: AtmospherePreset;
  readonly description: string;
  readonly camera: {
    readonly center: LngLatTuple;
    readonly zoom: number;
  };
  readonly defaultTarget: TargetProfile;
  readonly defaultThreatId: ThreatPresetId;
  readonly radars: readonly Omit<RadarSite, 'id'>[];
  readonly sampleWaypoints: readonly GeoPoint[];
}

export type UiTab = 'radars' | 'target' | 'attack' | 'simulate';

export type MobileSheetSnap = 'collapsed' | 'half' | 'expanded';
