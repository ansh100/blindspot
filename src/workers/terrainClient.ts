import type {
  DefendedTarget,
  GeoPoint,
  MonteCarloConfig,
  RadarSite,
  TargetProfile,
  ThreatProfile,
  ViewshedQuality,
  WorkerRequest,
  WorkerResponse,
} from '../types';

export type ViewshedResultMessage = Extract<WorkerResponse, { readonly type: 'VIEWSHED_RESULT' }>;
export type PathResultMessage = Extract<WorkerResponse, { readonly type: 'PATH_RESULT' }>;
export type SimulationResultMessage = Extract<
  WorkerResponse,
  { readonly type: 'SIMULATION_RESULT' }
>;
export type ProgressMessage = Extract<WorkerResponse, { readonly type: 'PROGRESS' }>;
export type ErrorMessage = Extract<WorkerResponse, { readonly type: 'ERROR' }>;

export interface TerrainClientCallbacks {
  readonly onProgress?: (progress: ProgressMessage) => void;
  readonly onViewshedResult: (result: ViewshedResultMessage) => void;
  readonly onPathResult?: (result: PathResultMessage) => void;
  readonly onSimulationResult?: (result: SimulationResultMessage) => void;
  readonly onError?: (error: ErrorMessage) => void;
}

/**
 * Main-thread client managing the dedicated viewshed, attack-path & Monte Carlo Web Worker
 * with independent monotonic requestIds, superseding cancellation, and stale-response filtering.
 */
export class TerrainClient {
  private readonly worker: Worker;
  private readonly callbacks: TerrainClientCallbacks;
  private nextRequestId = 1;
  private latestViewshedRequestId = 0;
  private latestPathRequestId = 0;
  private latestSimRequestId = 0;

  constructor(callbacks: TerrainClientCallbacks) {
    this.callbacks = callbacks;
    this.worker = new Worker(new URL('./viewshed.worker.ts', import.meta.url), {
      type: 'module',
    });

    this.worker.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
      this.handleResponse(event.data);
    });

    this.worker.addEventListener('error', (event: ErrorEvent) => {
      this.callbacks.onError?.({
        type: 'ERROR',
        requestId: this.latestViewshedRequestId,
        channel: 'viewshed',
        message: event.message || 'Terrain worker error',
        recoverable: true,
      });
    });
  }

  private handleResponse(message: WorkerResponse): void {
    if (message.type === 'CANCELLED') {
      return;
    }

    if (message.type === 'SIMULATION_RESULT') {
      if (message.requestId !== this.latestSimRequestId) {
        return;
      }
      this.callbacks.onSimulationResult?.(message);
      return;
    }

    if (message.type === 'PATH_RESULT') {
      if (message.requestId !== this.latestPathRequestId) {
        return;
      }
      this.callbacks.onPathResult?.(message);
      return;
    }

    if (message.type === 'VIEWSHED_RESULT') {
      if (message.requestId !== this.latestViewshedRequestId) {
        return;
      }
      this.callbacks.onViewshedResult(message);
      return;
    }

    if (message.channel === 'viewshed' && message.requestId !== this.latestViewshedRequestId) {
      return;
    }
    if (message.channel === 'path' && message.requestId !== this.latestPathRequestId) {
      return;
    }
    if (message.channel === 'simulation' && message.requestId !== this.latestSimRequestId) {
      return;
    }

    if (message.type === 'PROGRESS') {
      this.callbacks.onProgress?.(message);
      return;
    }

    if (message.type === 'ERROR') {
      this.callbacks.onError?.(message);
    }
  }

  computeViewshed(
    radars: readonly RadarSite[],
    target: TargetProfile,
    quality: ViewshedQuality,
  ): number {
    if (this.latestViewshedRequestId > 0) {
      const cancelMsg: WorkerRequest = {
        type: 'CANCEL',
        requestId: this.latestViewshedRequestId,
        channel: 'viewshed',
      };
      this.worker.postMessage(cancelMsg);
    }

    const requestId = this.nextRequestId;
    this.nextRequestId += 1;
    this.latestViewshedRequestId = requestId;

    const request: WorkerRequest = {
      type: 'COMPUTE_VIEWSHED',
      requestId,
      radars,
      target,
      quality,
    };
    this.worker.postMessage(request);
    return requestId;
  }

  analyzePath(
    radars: readonly RadarSite[],
    target: TargetProfile,
    threat: ThreatProfile,
    waypoints: readonly GeoPoint[],
  ): number {
    if (this.latestPathRequestId > 0) {
      const cancelMsg: WorkerRequest = {
        type: 'CANCEL',
        requestId: this.latestPathRequestId,
        channel: 'path',
      };
      this.worker.postMessage(cancelMsg);
    }

    const requestId = this.nextRequestId;
    this.nextRequestId += 1;
    this.latestPathRequestId = requestId;

    const request: WorkerRequest = {
      type: 'ANALYZE_PATH',
      requestId,
      radars,
      target,
      threat,
      waypoints,
    };
    this.worker.postMessage(request);
    return requestId;
  }

  runMonteCarlo(
    radars: readonly RadarSite[],
    target: TargetProfile,
    threat: ThreatProfile,
    waypoints: readonly GeoPoint[],
    defendedTarget: DefendedTarget | null,
    config: MonteCarloConfig,
  ): number {
    if (this.latestSimRequestId > 0) {
      const cancelMsg: WorkerRequest = {
        type: 'CANCEL',
        requestId: this.latestSimRequestId,
        channel: 'simulation',
      };
      this.worker.postMessage(cancelMsg);
    }

    const requestId = this.nextRequestId;
    this.nextRequestId += 1;
    this.latestSimRequestId = requestId;

    const request: WorkerRequest = {
      type: 'RUN_MONTE_CARLO',
      requestId,
      radars,
      target,
      threat,
      waypoints,
      defendedTarget,
      config,
    };
    this.worker.postMessage(request);
    return requestId;
  }

  clearCache(): void {
    const request: WorkerRequest = { type: 'CLEAR_CACHE' };
    this.worker.postMessage(request);
  }

  destroy(): void {
    this.worker.terminate();
  }
}
