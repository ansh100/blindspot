import type { GeoPoint, OperatorFaction, RadarCategory, RadarPresetId, TheaterRegion } from './domain';

export type TargetCategory =
  | 'airbase'
  | 'command_c2'
  | 'naval_base'
  | 'chokepoint'
  | 'energy_hydro';

export type TargetSide = 'blue' | 'regional';

export type TargetSector =
  | 'northern_western'
  | 'eastern_lac'
  | 'c2_naval_infra'
  | 'pakistan_targets'
  | 'china_tibet_targets'
  | 'global_targets'
  | 'regional_launch';

export type TargetHardening = 'soft' | 'moderate' | 'hardened';

export interface DefendedTarget {
  readonly id: string;
  readonly name: string;
  readonly category: TargetCategory;
  readonly side: TargetSide;
  readonly sector: TargetSector;
  readonly defenderFaction: OperatorFaction;
  readonly region: TheaterRegion;
  readonly opposingOriginIds?: readonly string[];
  readonly position: GeoPoint;
  readonly keepOutRadiusKm: number;
  readonly hardening: TargetHardening;
  readonly leakersToNeutralize: number;
  readonly notes: string;
}

export type DefenseTemplateId =
  | 'standard_2_tier'
  | 'indigenous_3_tier'
  | 'india_bmd_2tier'
  | 'india_full_spectrum'
  | 'pak_3_tier'
  | 'pak_airbase_shield'
  | 'pak_full_spectrum'
  | 'pla_western_iads'
  | 'pla_plateau_layered'
  | 'pla_bmd_shield'
  | 'pla_full_spectrum'
  | 'nato_layered_shield'
  | 'nato_point_defense'
  | 'nato_bmd_shield'
  | 'nato_full_spectrum'
  | 'russia_coastal_iads'
  | 'russia_bmd_shield'
  | 'russia_full_spectrum';

export type FiringDoctrine = '1_shot' | 'shoot_look_shoot' | 'shoot_shoot_look';

export type RaidArrivalMode = 'simultaneous_salvo' | 'staggered';

export type MonteCarloTrialCount = 100 | 250 | 500 | 1000;

export type KeepOutMode = 'threat_aware' | 'strict_standoff' | 'off';

export interface MonteCarloConfig {
  readonly trials: MonteCarloTrialCount;
  readonly seed: number;
  readonly raidSize: number; // 1..24 real weapons
  readonly decoyCount: number; // 0..12 decoys
  readonly arrivalMode: RaidArrivalMode;
  readonly staggerIntervalSec: number; // spacing in staggered mode
  readonly doctrine: FiringDoctrine;
  readonly enforceKeepOut: boolean;
  readonly keepOutMode?: KeepOutMode;
  readonly networkedIaccs?: boolean;
  readonly seadArmCount?: number; // 0..6 leading SEAD ARMs (RudraM-II / AARGM-ER class)
  readonly totWindowSec?: number; // 0..60 s Time-on-Target arrival window across multi-axis raids
}

export type FailureReasonKey =
  | 'terrain_remask'
  | 'low_pk_miss'
  | 'channel_saturation'
  | 'magazine_exhausted'
  | 'inside_keepout';

export interface WilsonInterval {
  readonly lowerPct: number;
  readonly upperPct: number;
}

export interface BatteryKillSummary {
  readonly radarId: string;
  readonly label: string;
  readonly presetId: RadarPresetId;
  readonly category: RadarCategory;
  readonly kills: number;
  readonly killSharePct: number;
  readonly meanInterceptorsFired: number;
}

export interface AxisSimulationSummary {
  readonly axisId: string;
  readonly label: string;
  readonly weaponsAllocated: number;
  readonly penetrationRatePct: number;
  readonly meanLeakers: number;
}

export interface MonteCarloTrialRecord {
  readonly trial: number;
  readonly leakers: number;
  readonly missionKilled: boolean;
  readonly interceptorsFired: number;
  readonly radarsSuppressed: number;
}

export interface MonteCarloResult {
  readonly trials: number;
  readonly seed: number;
  readonly raidSize: number;
  readonly decoyCount: number;
  readonly totalRealWeapons: number;
  readonly trialsWithLeaker: number;
  readonly penetrationRatePct: number;
  readonly penetrationCi95: WilsonInterval;
  readonly weaponLeakerRatePct: number;
  readonly missionKillThreshold: number;
  readonly missionKillTrials: number;
  readonly missionKillRatePct: number;
  readonly missionKillCi95: WilsonInterval;
  readonly meanLeakersPerTrial: number;
  readonly meanInterceptorsFired: number;
  readonly totalKills: number;
  readonly killsByBattery: readonly BatteryKillSummary[];
  readonly failureBreakdown: Readonly<Record<FailureReasonKey, number>>;
  readonly totalFailedRealWeapons: number;
  readonly meanDefenseCostUsdK: number;
  readonly meanOffenseCostUsdK: number;
  readonly costExchangeRatio: number | null;
  readonly networkedIaccs: boolean;
  readonly remoteCuedKills: number;
  readonly effectiveKeepOutKm?: number;
  readonly radarsSuppressedMean?: number;
  readonly ewBurnThroughDegradationPct?: number;
  readonly axisResults?: readonly AxisSimulationSummary[];
  readonly c2DegradedTrialPct?: number;
  readonly trialRecords?: readonly MonteCarloTrialRecord[];
  readonly computeTimeMs: number;
}

export type SensitivitySweepAxis = 'altitude' | 'salvo' | 'rcs';

export interface SensitivitySweepConfig {
  readonly axis: SensitivitySweepAxis;
  readonly trialsPerPoint: number; // 30..100 (default 50)
  readonly values?: readonly number[];
}

export interface SensitivitySweepPoint {
  readonly axisValue: number;
  readonly label: string;
  readonly penetrationRatePct: number;
  readonly penetrationCi95: WilsonInterval;
  readonly missionKillRatePct: number;
  readonly missionKillCi95: WilsonInterval;
  readonly meanInterceptorsFired: number;
  readonly meanLeakersPerTrial: number;
  readonly radarsSuppressedMean: number;
  readonly costExchangeRatio: number | null;
}

export interface SensitivitySweepResult {
  readonly axis: SensitivitySweepAxis;
  readonly axisLabel: string;
  readonly trialsPerPoint: number;
  readonly seed: number;
  readonly points: readonly SensitivitySweepPoint[];
  readonly thresholdKneeIndex: number | null;
  readonly thresholdKneeLabel: string | null;
  readonly computeTimeMs: number;
}

export interface AbComparisonBaseline {
  readonly pinnedAtIso: string;
  readonly seed: number;
  readonly configTag: string;
  readonly result: MonteCarloResult;
  readonly activeRadarCount: number;
  readonly networkedIaccs: boolean;
  readonly atmosphere: import('./domain').AtmospherePreset;
  readonly sojEnabled: boolean;
  readonly spjEnabled: boolean;
  readonly seadArmCount: number;
}

export interface AbComparisonDelta {
  /** Signed B - A differences; negative values represent defense improvements for all 5 metrics. */
  readonly penetrationDeltaPct: number;
  readonly missionKillDeltaPct: number;
  readonly interceptorsDelta: number;
  readonly suppressedRadarsDelta: number;
  /** Defense/Offense ratio delta (B - A). Negative = cheaper defense per offense dollar (improvement). */
  readonly costExchangeDelta: number | null;
  readonly sameSeed: boolean;
}

export type BearingStatus = 'defended' | 'marginal' | 'blind';

export interface BearingVulnerability {
  readonly bearingDeg: number; // 0, 10, ..., 350 (inbound azimuth from target outward)
  readonly status: BearingStatus;
  readonly startPoint: GeoPoint;
  readonly interceptKm: number | null;
  readonly firstDetectionKm: number | null;
  readonly interceptingRadarLabel: string | null;
  readonly engagedViaDatalink: boolean;
  readonly cueingSensorLabel: string | null;
  readonly longestLockSec: number;
  readonly insideKeepOutOnly: boolean;
}

export interface VulnerabilityRoseResult {
  readonly targetId: string;
  readonly targetName: string;
  readonly corridorLengthKm: number;
  readonly enforceKeepOut: boolean;
  readonly keepOutMode?: KeepOutMode;
  readonly effectiveKeepOutKm?: number;
  readonly networkedIaccs: boolean;
  readonly bearings: readonly BearingVulnerability[];
  readonly defendedCount: number;
  readonly marginalCount: number;
  readonly blindCount: number;
  readonly perimeterSecurityPct: number;
  readonly worstBearingDeg: number;
  readonly computeTimeMs: number;
}

export interface SiteOptimizerConfig {
  readonly presetId: RadarPresetId;
  readonly minRadiusKm: number;
  readonly maxRadiusKm: number;
  readonly corridorLengthKm: number;
  readonly enforceKeepOut: boolean;
  readonly keepOutMode?: KeepOutMode;
  readonly networkedIaccs: boolean;
}

export interface OptimizedSiteCandidate {
  readonly rank: 1 | 2 | 3;
  readonly presetId: RadarPresetId;
  readonly position: GeoPoint;
  readonly elevationM: number;
  readonly distanceFromTargetKm: number;
  readonly bearingFromTargetDeg: number;
  readonly blindBearingsClosed: number;
  readonly closedBearingsDeg: readonly number[];
  readonly baselineDefendedCount: number;
  readonly projectedDefendedCount: number;
  readonly baselineSecurityPct: number;
  readonly projectedSecurityPct: number;
  readonly label: string;
}

export interface SiteOptimizerResult {
  readonly targetId: string;
  readonly presetId: RadarPresetId;
  readonly baselineDefendedCount: number;
  readonly baselineSecurityPct: number;
  readonly totalBlindBearings: number;
  readonly evaluatedCandidates: number;
  readonly candidates: readonly OptimizedSiteCandidate[];
  readonly message: string | null;
  readonly computeTimeMs: number;
}
