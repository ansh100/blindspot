import type { GeoPoint, RadarCategory, RadarPresetId } from './domain';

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
  | 'regional_launch';

export type TargetHardening = 'soft' | 'moderate' | 'hardened';

export interface DefendedTarget {
  readonly id: string;
  readonly name: string;
  readonly category: TargetCategory;
  readonly side: TargetSide;
  readonly sector: TargetSector;
  readonly position: GeoPoint;
  readonly keepOutRadiusKm: number;
  readonly hardening: TargetHardening;
  readonly leakersToNeutralize: number;
  readonly notes: string;
}

export type FiringDoctrine = '1_shot' | 'shoot_look_shoot' | 'shoot_shoot_look';

export type RaidArrivalMode = 'simultaneous_salvo' | 'staggered';

export type MonteCarloTrialCount = 100 | 250 | 500 | 1000;

export interface MonteCarloConfig {
  readonly trials: MonteCarloTrialCount;
  readonly seed: number;
  readonly raidSize: number; // 1..24 real weapons
  readonly decoyCount: number; // 0..12 decoys
  readonly arrivalMode: RaidArrivalMode;
  readonly staggerIntervalSec: number; // spacing in staggered mode
  readonly doctrine: FiringDoctrine;
  readonly enforceKeepOut: boolean;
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
  readonly computeTimeMs: number;
}
