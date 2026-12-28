import type { PathAnalysisResult, ViewshedStats } from './analysis';
import type {
  GeoPoint,
  OverlayCorners,
  RadarSite,
  TargetProfile,
  ThreatProfile,
} from './domain';

export type ViewshedQuality = 'preview' | 'full';
export type WorkerChannel = 'viewshed' | 'path';

export type WorkerRequest =
  | {
      readonly type: 'COMPUTE_VIEWSHED';
      readonly requestId: number;
      readonly radars: readonly RadarSite[];
      readonly target: TargetProfile;
      readonly quality: ViewshedQuality;
    }
  | {
      readonly type: 'ANALYZE_PATH';
      readonly requestId: number;
      readonly radars: readonly RadarSite[];
      readonly target: TargetProfile;
      readonly threat: ThreatProfile;
      readonly waypoints: readonly GeoPoint[];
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
      readonly stage: 'fetching_tiles' | 'raycasting' | 'compositing';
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
