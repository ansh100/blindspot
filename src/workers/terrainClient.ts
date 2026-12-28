import type {
  RadarSite,
  TargetProfile,
  ViewshedQuality,
  WorkerRequest,
  WorkerResponse,
} from '../types';

export type ViewshedResultMessage = Extract<WorkerResponse, { readonly type: 'VIEWSHED_RESULT' }>;
export type ProgressMessage = Extract<WorkerResponse, { readonly type: 'PROGRESS' }>;
export type ErrorMessage = Extract<WorkerResponse, { readonly type: 'ERROR' }>;

export interface TerrainClientCallbacks {
  readonly onProgress?: (progress: ProgressMessage) => void;
  readonly onViewshedResult: (result: ViewshedResultMessage) => void;
  readonly onError?: (error: ErrorMessage) => void;
}

/**
 * Main-thread client managing the dedicated viewshed Web Worker with
 * monotonic requestIds, automatic superseding cancellation, and stale-response filtering.
 */
export class TerrainClient {
  private readonly worker: Worker;
  private readonly callbacks: TerrainClientCallbacks;
  private nextRequestId = 1;
  private latestViewshedRequestId = 0;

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
    if (message.type === 'CANCELLED' || message.type === 'PATH_RESULT') {
      return;
    }

    if (message.type === 'VIEWSHED_RESULT' || message.channel === 'viewshed') {
      if (message.requestId !== this.latestViewshedRequestId) {
        return;
      }
    }

    if (message.type === 'PROGRESS') {
      this.callbacks.onProgress?.(message);
      return;
    }

    if (message.type === 'VIEWSHED_RESULT') {
      this.callbacks.onViewshedResult(message);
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

  clearCache(): void {
    const request: WorkerRequest = { type: 'CLEAR_CACHE' };
    this.worker.postMessage(request);
  }

  destroy(): void {
    this.worker.terminate();
  }
}
