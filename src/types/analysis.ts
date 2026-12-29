import type { FlightProfileType, GeoPoint, GuidanceType } from './domain';

export interface ViewshedStats {
  readonly activeRadarCount: number;
  readonly demZoom: 8 | 9 | 10;
  readonly computeTimeMs: number;
  readonly tilesFetched: number;
  readonly tilesCached: number;
  readonly tileErrors: number;
  readonly coverageAreaKm2: number;
  readonly overlapAreaKm2: number;
  readonly brochureAreaKm2: number;
  readonly coverageVsBrochurePct: number;
  readonly siteGroundElevationsM: Readonly<Record<string, number>>;
}

export type PathSampleState = 'undetected' | 'detected' | 'locked';

export interface PathSample {
  readonly distanceKm: number;
  readonly timeSec: number;
  readonly position: GeoPoint;
  readonly headingDeg: number;
  readonly terrainElevationM: number;
  readonly targetAltitudeMsl: number;
  readonly minVisibleAltitudeMsl: number | null;
  readonly state: PathSampleState;
  readonly detectingRadarIds: readonly string[];
  readonly lockingRadarIds: readonly string[];
  readonly remoteLockingRadarIds: readonly string[];
  readonly cueingSensorLabels: readonly string[];
  readonly nearestDetectingRangeKm: number | null;
  readonly inDopplerNotch?: boolean;
  readonly instantSpeedMps?: number;
  readonly pitchDeg?: number;
  readonly flightPhase?: 'boost' | 'midcourse' | 'reentry';
}

export type TrackState = 'none' | 'tentative' | 'firm' | 'coasting' | 'dropped';

export interface TrackFile {
  readonly state: TrackState;
  readonly scanWindow: readonly boolean[];
  readonly lastDetectedTimeSec: number | null;
  readonly firmSinceSec: number | null;
  readonly coastingSec: number;
  readonly primarySensorId: string | null;
  readonly primarySensorLabel: string | null;
  readonly estimatedPosition: GeoPoint | null;
  readonly estimatedAltMsl: number;
}

export type InterceptorPhase =
  | 'boost'
  | 'midcourse_loft'
  | 'terminal_active'
  | 'ballistic_lost'
  | 'impact';

export type InterceptorOutcome = 'hit' | 'missed' | 'lost_lock' | 'fuel_exhausted';

export interface InterceptorTrackPoint {
  readonly timeSec: number;
  readonly position: GeoPoint;
  readonly altitudeMsl: number;
  readonly routeDistanceKm: number;
  readonly speedMps: number;
  readonly phase: InterceptorPhase;
}

export interface LaunchedInterceptor {
  readonly id: string;
  readonly batteryId: string;
  readonly batteryLabel: string;
  readonly guidanceType: GuidanceType;
  readonly engagedViaDatalink: boolean;
  readonly cueingSensorLabel: string | null;
  readonly launchTimeSec: number;
  readonly pitbullTimeSec: number | null;
  readonly endTimeSec: number;
  readonly cpaMeters: number;
  readonly terminalSpeedMps: number;
  readonly terminalPk: number;
  readonly outcome: InterceptorOutcome;
  readonly track: readonly InterceptorTrackPoint[];
}

export type InterceptVerdictLevel = 'evaded' | 'marginal' | 'intercepted';

export interface InterceptVerdict {
  readonly level: InterceptVerdictLevel;
  readonly label: string;
  readonly summary: string;
  readonly totalExposureSec: number;
  readonly totalLockSec: number;
  readonly longestContinuousLockSec: number;
  readonly exposedDistancePct: number;
  readonly firstDetectionSampleIndex: number | null;
  readonly firstDetectionKm: number | null;
  readonly firstDetectionTimeSec: number | null;
  readonly firstDetectionPosition: GeoPoint | null;
  readonly firstDetectingRadarLabel: string | null;
  readonly interceptSampleIndex: number | null;
  readonly interceptKm: number | null;
  readonly interceptTimeSec: number | null;
  readonly interceptPosition: GeoPoint | null;
  readonly interceptingRadarId: string | null;
  readonly interceptingRadarLabel: string | null;
  readonly interceptSlantRangeKm: number | null;
  readonly engagedViaDatalink: boolean;
  readonly cueingSensorLabel: string | null;
  readonly peakSimultaneousLocks: number;
  readonly interceptInsideKeepOut?: boolean;
  readonly interceptDistToTargetKm?: number | null;
  readonly effectiveKeepOutKm?: number;
}

export interface PathAnalysisResult {
  readonly totalDistanceKm: number;
  readonly totalDurationSec: number;
  readonly samples: readonly PathSample[];
  readonly verdict: InterceptVerdict;
  readonly interceptorFlights: readonly LaunchedInterceptor[];
  readonly threatDestroyedTimeSec: number | null;
  readonly firstFirmTrackTimeSec: number | null;
  readonly routeDemZoom?: 8 | 9 | 10 | 11;
  readonly apogeeMetersMsl?: number;
  readonly peakReentrySpeedMps?: number;
  readonly flightProfile?: FlightProfileType;
  readonly computeTimeMs: number;
}

export type SalvoSpacingMode = 'tight_3s' | 'staggered_8s';

export interface SalvoPlaybackConfig {
  readonly payloadCount: number; // 1..12 real weapons (default 1 = legacy single-shot)
  readonly decoyCount: number; // 0..4 decoys (default 0)
  readonly spacingMode: SalvoSpacingMode;
}

export type SalvoPayloadOutcome = 'intercepted' | 'late_hit_keepout' | 'leaker';

export interface SalvoPayloadTrack {
  readonly id: string;
  readonly label: string;
  readonly axisId: string;
  readonly axisIndex: number;
  readonly isDecoy: boolean;
  readonly launchTimeSec: number;
  readonly arrivalTimeSec: number;
  readonly outcome: SalvoPayloadOutcome;
  readonly interceptTimeSec: number | null;
  readonly interceptPosition: GeoPoint | null;
  readonly interceptedByRadarId: string | null;
  readonly interceptedByRadarLabel: string | null;
  readonly waypoints: readonly GeoPoint[];
  readonly flightProfile?: FlightProfileType;
  readonly apogeeMetersMsl?: number;
  readonly trajectorySamples?: readonly {
    readonly relTimeSec: number;
    readonly position: GeoPoint;
    readonly headingDeg: number;
    readonly altitudeMsl: number;
  }[];
}

export interface SalvoInterceptorFlight extends LaunchedInterceptor {
  readonly targetPayloadId: string;
  readonly absLaunchTimeSec: number;
  readonly absEndTimeSec: number;
}

export interface SalvoPlaybackResult {
  readonly config: SalvoPlaybackConfig;
  readonly totalDurationSec: number;
  readonly payloads: readonly SalvoPayloadTrack[];
  readonly interceptorFlights: readonly SalvoInterceptorFlight[];
  readonly totalRealPayloads: number;
  readonly interceptedRealCount: number;
  readonly lateKeepOutRealCount: number;
  readonly leakerRealCount: number;
  readonly decoysEngagedCount: number;
  readonly totalInterceptorsFired: number;
  readonly computeTimeMs: number;
}
