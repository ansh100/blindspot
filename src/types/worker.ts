import type { PathAnalysisResult, SalvoPlaybackConfig, SalvoPlaybackResult, ViewshedStats } from './analysis';
import type {
  AtmospherePreset,
  AttackAxis,
  GeoPoint,
  OverlayCorners,
  RadarSite,
  StandoffJammer,
  TargetProfile,
  ThreatProfile,
} from './domain';
import type {
  DefendedTarget,
  FiringDoctrine,
  KeepOutMode,
  MonteCarloConfig,
  MonteCarloResult,
  SensitivitySweepConfig,
  SensitivitySweepResult,
  SiteOptimizerConfig,
  SiteOptimizerResult,
  VulnerabilityRoseResult,
} from './simulation';

export type ViewshedQuality = 'preview' | 'full';
export type WorkerChannel =
  | 'viewshed'
  | 'path'
  | 'simulation'
  | 'rose'
  | 'optimizer'
  | 'sweep'
  | 'salvo';

export type WorkerRequest =
  | {
      readonly type: 'COMPUTE_VIEWSHED';
      readonly requestId: number;
      readonly radars: readonly RadarSite[];
      readonly target: TargetProfile;
      readonly quality: ViewshedQuality;
      readonly atmosphere?: AtmospherePreset;
      readonly threat?: ThreatProfile;
      readonly standoffJammer?: StandoffJammer | null;
      readonly selfProtectionJamming?: boolean;
    }
  | {
      readonly type: 'ANALYZE_PATH';
      readonly requestId: number;
      readonly radars: readonly RadarSite[];
      readonly target: TargetProfile;
      readonly threat: ThreatProfile;
      readonly waypoints: readonly GeoPoint[];
      readonly networkedIaccs?: boolean;
      readonly defendedTarget?: DefendedTarget | null;
      readonly effectiveKeepOutKm?: number;
      readonly atmosphere?: AtmospherePreset;
      readonly standoffJammer?: StandoffJammer | null;
      readonly selfProtectionJamming?: boolean;
    }
  | {
      readonly type: 'RUN_MONTE_CARLO';
      readonly requestId: number;
      readonly radars: readonly RadarSite[];
      readonly target: TargetProfile;
      readonly threat: ThreatProfile;
      readonly waypoints: readonly GeoPoint[];
      readonly secondaryAxes?: readonly AttackAxis[];
      readonly defendedTarget: DefendedTarget | null;
      readonly config: MonteCarloConfig;
      readonly atmosphere?: AtmospherePreset;
      readonly standoffJammer?: StandoffJammer | null;
      readonly selfProtectionJamming?: boolean;
    }
  | {
      readonly type: 'COMPUTE_VULNERABILITY_ROSE';
      readonly requestId: number;
      readonly radars: readonly RadarSite[];
      readonly target: TargetProfile;
      readonly threat: ThreatProfile;
      readonly defendedTarget: DefendedTarget;
      readonly corridorLengthKm: number;
      readonly enforceKeepOut: boolean;
      readonly keepOutMode?: KeepOutMode;
      readonly networkedIaccs: boolean;
      readonly atmosphere?: AtmospherePreset;
      readonly standoffJammer?: StandoffJammer | null;
      readonly selfProtectionJamming?: boolean;
    }
  | {
      readonly type: 'OPTIMIZE_GAP_FILLER';
      readonly requestId: number;
      readonly radars: readonly RadarSite[];
      readonly target: TargetProfile;
      readonly threat: ThreatProfile;
      readonly defendedTarget: DefendedTarget;
      readonly config: SiteOptimizerConfig;
      readonly baselineRose?: VulnerabilityRoseResult | null;
      readonly atmosphere?: AtmospherePreset;
      readonly standoffJammer?: StandoffJammer | null;
      readonly selfProtectionJamming?: boolean;
    }
  | {
      readonly type: 'RUN_SENSITIVITY_SWEEP';
      readonly requestId: number;
      readonly radars: readonly RadarSite[];
      readonly target: TargetProfile;
      readonly threat: ThreatProfile;
      readonly waypoints: readonly GeoPoint[];
      readonly secondaryAxes?: readonly AttackAxis[];
      readonly defendedTarget: DefendedTarget | null;
      readonly baseSimConfig: MonteCarloConfig;
      readonly sweepConfig: SensitivitySweepConfig;
      readonly atmosphere?: AtmospherePreset;
      readonly standoffJammer?: StandoffJammer | null;
      readonly selfProtectionJamming?: boolean;
    }
  | {
      readonly type: 'RUN_SALVO_PLAYBACK';
      readonly requestId: number;
      readonly radars: readonly RadarSite[];
      readonly target: TargetProfile;
      readonly threat: ThreatProfile;
      readonly waypoints: readonly GeoPoint[];
      readonly secondaryAxes?: readonly AttackAxis[];
      readonly defendedTarget: DefendedTarget | null;
      readonly effectiveKeepOutKm: number;
      readonly networkedIaccs: boolean;
      readonly doctrine: FiringDoctrine;
      readonly salvoConfig: SalvoPlaybackConfig;
      readonly atmosphere?: AtmospherePreset;
      readonly standoffJammer?: StandoffJammer | null;
      readonly selfProtectionJamming?: boolean;
      readonly seed?: number;
    }
  | {
      readonly type: 'CANCEL';
      readonly requestId: number;
      readonly channel: WorkerChannel | 'all';
    }
  | {
      readonly type: 'CLEAR_CACHE';
    };

export type WorkerResponse =
  | {
      readonly type: 'PROGRESS';
      readonly requestId: number;
      readonly channel: WorkerChannel;
      readonly stage:
        | 'fetching_tiles'
        | 'raycasting'
        | 'compositing'
        | 'simulating'
        | 'scanning_rose'
        | 'optimizing'
        | 'sweeping'
        | 'salvo';
      readonly completed: number;
      readonly total: number;
    }
  | {
      readonly type: 'VIEWSHED_RESULT';
      readonly requestId: number;
      readonly quality: ViewshedQuality;
      readonly width: number;
      readonly height: number;
      readonly bounds: OverlayCorners;
      readonly rgbaBuffer: ArrayBuffer;
      readonly stats: ViewshedStats;
    }
  | {
      readonly type: 'PATH_RESULT';
      readonly requestId: number;
      readonly analysis: PathAnalysisResult;
    }
  | {
      readonly type: 'SIMULATION_RESULT';
      readonly requestId: number;
      readonly result: MonteCarloResult;
    }
  | {
      readonly type: 'ROSE_RESULT';
      readonly requestId: number;
      readonly result: VulnerabilityRoseResult;
    }
  | {
      readonly type: 'OPTIMIZER_RESULT';
      readonly requestId: number;
      readonly result: SiteOptimizerResult;
    }
  | {
      readonly type: 'SENSITIVITY_SWEEP_RESULT';
      readonly requestId: number;
      readonly result: SensitivitySweepResult;
    }
  | {
      readonly type: 'SALVO_PLAYBACK_RESULT';
      readonly requestId: number;
      readonly result: SalvoPlaybackResult;
    }
  | {
      readonly type: 'CANCELLED';
      readonly requestId: number;
      readonly channel: WorkerChannel;
    }
  | {
      readonly type: 'ERROR';
      readonly requestId: number;
      readonly channel: WorkerChannel;
      readonly message: string;
      readonly recoverable: boolean;
    };
