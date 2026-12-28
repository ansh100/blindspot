import type { GeoPoint } from './domain';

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

export interface PathSample {
  readonly distanceKm: number;
  readonly timeSec: number;
  readonly position: GeoPoint;
  readonly terrainElevationM: number;
  readonly targetAltitudeMsl: number;
  readonly minVisibleAltitudeMsl: number | null;
  readonly detectingRadarIds: readonly string[];
  readonly nearestDetectingRangeKm: number | null;
}

export type InterceptVerdictLevel = 'evaded' | 'marginal' | 'high_intercept';

export interface InterceptVerdict {
  readonly level: InterceptVerdictLevel;
  readonly label: string;
  readonly summary: string;
  readonly totalExposureSec: number;
  readonly longestContinuousLockSec: number;
  readonly exposedDistancePct: number;
  readonly firstDetectionKm: number | null;
  readonly peakSimultaneousLocks: number;
}

export interface PathAnalysisResult {
  readonly totalDistanceKm: number;
  readonly totalDurationSec: number;
  readonly samples: readonly PathSample[];
  readonly verdict: InterceptVerdict;
  readonly computeTimeMs: number;
}
