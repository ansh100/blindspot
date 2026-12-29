import type {
  AtmospherePreset,
  AttackAxis,
  DefendedTarget,
  FiringDoctrine,
  GeoPoint,
  KeepOutMode,
  MonteCarloConfig,
  RadarSite,
  SalvoPlaybackConfig,
  SensitivitySweepConfig,
  SiteOptimizerConfig,
  StandoffJammer,
  TargetProfile,
  ThreatProfile,
  ViewshedQuality,
  VulnerabilityRoseResult,
  WorkerChannel,
  WorkerRequest,
  WorkerResponse,
} from '../types';

export type ViewshedResultMessage = Extract<WorkerResponse, { readonly type: 'VIEWSHED_RESULT' }>;
export type PathResultMessage = Extract<WorkerResponse, { readonly type: 'PATH_RESULT' }>;
export type SimulationResultMessage = Extract<
  WorkerResponse,
  { readonly type: 'SIMULATION_RESULT' }
>;
export type RoseResultMessage = Extract<WorkerResponse, { readonly type: 'ROSE_RESULT' }>;
export type OptimizerResultMessage = Extract<WorkerResponse, { readonly type: 'OPTIMIZER_RESULT' }>;
export type SweepResultMessage = Extract<
  WorkerResponse,
  { readonly type: 'SENSITIVITY_SWEEP_RESULT' }
>;
export type SalvoResultMessage = Extract<
  WorkerResponse,
  { readonly type: 'SALVO_PLAYBACK_RESULT' }
>;
export type ProgressMessage = Extract<WorkerResponse, { readonly type: 'PROGRESS' }>;
export type ErrorMessage = Extract<WorkerResponse, { readonly type: 'ERROR' }>;

export interface TerrainClientCallbacks {
  readonly onProgress?: (progress: ProgressMessage) => void;
  readonly onViewshedResult: (result: ViewshedResultMessage) => void;
  readonly onPathResult?: (result: PathResultMessage) => void;
  readonly onSimulationResult?: (result: SimulationResultMessage) => void;
  readonly onRoseResult?: (result: RoseResultMessage) => void;
  readonly onOptimizerResult?: (result: OptimizerResultMessage) => void;
  readonly onSweepResult?: (result: SweepResultMessage) => void;
  readonly onSalvoResult?: (result: SalvoResultMessage) => void;
  readonly onError?: (error: ErrorMessage) => void;
}

/**
 * Main-thread client managing the dedicated viewshed, attack-path, Monte Carlo,
 * 360° Vulnerability Rose & Site Optimizer Web Worker with independent monotonic requestIds.
 */
export class TerrainClient {
  private readonly worker: Worker;
  private readonly callbacks: TerrainClientCallbacks;
  private nextRequestId = 1;
  private latestViewshedRequestId = 0;
  private latestPathRequestId = 0;
  private latestSimRequestId = 0;
  private latestRoseRequestId = 0;
  private latestOptimizerRequestId = 0;
  private latestSweepRequestId = 0;
  private latestSalvoRequestId = 0;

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

    if (message.type === 'OPTIMIZER_RESULT') {
      if (message.requestId !== this.latestOptimizerRequestId) {
        return;
      }
      this.callbacks.onOptimizerResult?.(message);
      return;
    }

    if (message.type === 'SENSITIVITY_SWEEP_RESULT') {
      if (message.requestId !== this.latestSweepRequestId) {
        return;
      }
      this.callbacks.onSweepResult?.(message);
      return;
    }

    if (message.type === 'SALVO_PLAYBACK_RESULT') {
      if (message.requestId !== this.latestSalvoRequestId) {
        return;
      }
      this.callbacks.onSalvoResult?.(message);
      return;
    }

    if (message.type === 'ROSE_RESULT') {
      if (message.requestId !== this.latestRoseRequestId) {
        return;
      }
      this.callbacks.onRoseResult?.(message);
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
    if (message.channel === 'rose' && message.requestId !== this.latestRoseRequestId) {
      return;
    }
    if (message.channel === 'optimizer' && message.requestId !== this.latestOptimizerRequestId) {
      return;
    }
    if (message.channel === 'sweep' && message.requestId !== this.latestSweepRequestId) {
      return;
    }
    if (message.channel === 'salvo' && message.requestId !== this.latestSalvoRequestId) {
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
    atmosphere: AtmospherePreset = 'standard',
    threat?: ThreatProfile,
    standoffJammer: StandoffJammer | null = null,
    selfProtectionJamming = false,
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
      atmosphere,
      threat,
      standoffJammer,
      selfProtectionJamming,
    };
    this.worker.postMessage(request);
    return requestId;
  }

  analyzePath(
    radars: readonly RadarSite[],
    target: TargetProfile,
    threat: ThreatProfile,
    waypoints: readonly GeoPoint[],
    networkedIaccs = false,
    defendedTarget: DefendedTarget | null = null,
    effectiveKeepOutKm = 0,
    atmosphere: AtmospherePreset = 'standard',
    standoffJammer: StandoffJammer | null = null,
    selfProtectionJamming = false,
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
      networkedIaccs,
      defendedTarget,
      effectiveKeepOutKm,
      atmosphere,
      standoffJammer,
      selfProtectionJamming,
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
    atmosphere: AtmospherePreset = 'standard',
    standoffJammer: StandoffJammer | null = null,
    selfProtectionJamming = false,
    secondaryAxes?: readonly AttackAxis[],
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
      ...(secondaryAxes && secondaryAxes.length > 0 ? { secondaryAxes } : {}),
      defendedTarget,
      config,
      atmosphere,
      standoffJammer,
      selfProtectionJamming,
    };
    this.worker.postMessage(request);
    return requestId;
  }

  computeVulnerabilityRose(
    radars: readonly RadarSite[],
    target: TargetProfile,
    threat: ThreatProfile,
    defendedTarget: DefendedTarget,
    corridorLengthKm: number,
    enforceKeepOut: boolean,
    networkedIaccs: boolean,
    keepOutMode?: KeepOutMode,
    atmosphere: AtmospherePreset = 'standard',
    standoffJammer: StandoffJammer | null = null,
    selfProtectionJamming = false,
  ): number {
    if (this.latestRoseRequestId > 0) {
      const cancelMsg: WorkerRequest = {
        type: 'CANCEL',
        requestId: this.latestRoseRequestId,
        channel: 'rose',
      };
      this.worker.postMessage(cancelMsg);
    }

    const requestId = this.nextRequestId;
    this.nextRequestId += 1;
    this.latestRoseRequestId = requestId;

    const request: WorkerRequest = {
      type: 'COMPUTE_VULNERABILITY_ROSE',
      requestId,
      radars,
      target,
      threat,
      defendedTarget,
      corridorLengthKm,
      enforceKeepOut,
      keepOutMode,
      networkedIaccs,
      atmosphere,
      standoffJammer,
      selfProtectionJamming,
    };
    this.worker.postMessage(request);
    return requestId;
  }

  optimizeGapFiller(
    radars: readonly RadarSite[],
    target: TargetProfile,
    threat: ThreatProfile,
    defendedTarget: DefendedTarget,
    config: SiteOptimizerConfig,
    baselineRose?: VulnerabilityRoseResult | null,
    atmosphere: AtmospherePreset = 'standard',
    standoffJammer: StandoffJammer | null = null,
    selfProtectionJamming = false,
  ): number {
    if (this.latestOptimizerRequestId > 0) {
      const cancelMsg: WorkerRequest = {
        type: 'CANCEL',
        requestId: this.latestOptimizerRequestId,
        channel: 'optimizer',
      };
      this.worker.postMessage(cancelMsg);
    }

    const requestId = this.nextRequestId;
    this.nextRequestId += 1;
    this.latestOptimizerRequestId = requestId;

    const request: WorkerRequest = {
      type: 'OPTIMIZE_GAP_FILLER',
      requestId,
      radars,
      target,
      threat,
      defendedTarget,
      config,
      baselineRose,
      atmosphere,
      standoffJammer,
      selfProtectionJamming,
    };
    this.worker.postMessage(request);
    return requestId;
  }

  runSensitivitySweep(
    radars: readonly RadarSite[],
    target: TargetProfile,
    threat: ThreatProfile,
    waypoints: readonly GeoPoint[],
    defendedTarget: DefendedTarget | null,
    baseSimConfig: MonteCarloConfig,
    sweepConfig: SensitivitySweepConfig,
    atmosphere: AtmospherePreset = 'standard',
    standoffJammer: StandoffJammer | null = null,
    selfProtectionJamming = false,
    secondaryAxes?: readonly AttackAxis[],
  ): number {
    if (this.latestSweepRequestId > 0) {
      const cancelMsg: WorkerRequest = {
        type: 'CANCEL',
        requestId: this.latestSweepRequestId,
        channel: 'sweep',
      };
      this.worker.postMessage(cancelMsg);
    }

    const requestId = this.nextRequestId;
    this.nextRequestId += 1;
    this.latestSweepRequestId = requestId;

    const request: WorkerRequest = {
      type: 'RUN_SENSITIVITY_SWEEP',
      requestId,
      radars,
      target,
      threat,
      waypoints,
      ...(secondaryAxes && secondaryAxes.length > 0 ? { secondaryAxes } : {}),
      defendedTarget,
      baseSimConfig,
      sweepConfig,
      atmosphere,
      standoffJammer,
      selfProtectionJamming,
    };
    this.worker.postMessage(request);
    return requestId;
  }

  runSalvoPlayback(
    radars: readonly RadarSite[],
    target: TargetProfile,
    threat: ThreatProfile,
    waypoints: readonly GeoPoint[],
    defendedTarget: DefendedTarget | null,
    effectiveKeepOutKm: number,
    networkedIaccs: boolean,
    doctrine: FiringDoctrine,
    salvoConfig: SalvoPlaybackConfig,
    atmosphere: AtmospherePreset = 'standard',
    standoffJammer: StandoffJammer | null = null,
    selfProtectionJamming = false,
    secondaryAxes?: readonly AttackAxis[],
    seed = 4242,
  ): number {
    if (this.latestSalvoRequestId > 0) {
      const cancelMsg: WorkerRequest = {
        type: 'CANCEL',
        requestId: this.latestSalvoRequestId,
        channel: 'salvo',
      };
      this.worker.postMessage(cancelMsg);
    }

    const requestId = this.nextRequestId;
    this.nextRequestId += 1;
    this.latestSalvoRequestId = requestId;

    const request: WorkerRequest = {
      type: 'RUN_SALVO_PLAYBACK',
      requestId,
      radars,
      target,
      threat,
      waypoints,
      ...(secondaryAxes && secondaryAxes.length > 0 ? { secondaryAxes } : {}),
      defendedTarget,
      effectiveKeepOutKm,
      networkedIaccs,
      doctrine,
      salvoConfig,
      atmosphere,
      standoffJammer,
      selfProtectionJamming,
      seed,
    };
    this.worker.postMessage(request);
    return requestId;
  }

  cancelChannel(channel: WorkerChannel): void {
    const requestId =
      channel === 'viewshed'
        ? this.latestViewshedRequestId
        : channel === 'path'
          ? this.latestPathRequestId
          : channel === 'simulation'
            ? this.latestSimRequestId
            : channel === 'rose'
              ? this.latestRoseRequestId
              : channel === 'optimizer'
                ? this.latestOptimizerRequestId
                : channel === 'sweep'
                  ? this.latestSweepRequestId
                  : this.latestSalvoRequestId;

    if (requestId > 0) {
      const cancelMsg: WorkerRequest = {
        type: 'CANCEL',
        requestId,
        channel,
      };
      this.worker.postMessage(cancelMsg);
    }

    // Advance the channel's expected requestId so any already-queued response is dropped.
    const tombstone = this.nextRequestId;
    this.nextRequestId += 1;
    if (channel === 'viewshed') this.latestViewshedRequestId = tombstone;
    else if (channel === 'path') this.latestPathRequestId = tombstone;
    else if (channel === 'simulation') this.latestSimRequestId = tombstone;
    else if (channel === 'rose') this.latestRoseRequestId = tombstone;
    else if (channel === 'optimizer') this.latestOptimizerRequestId = tombstone;
    else if (channel === 'sweep') this.latestSweepRequestId = tombstone;
    else this.latestSalvoRequestId = tombstone;
  }

  clearCache(): void {
    const request: WorkerRequest = { type: 'CLEAR_CACHE' };
    this.worker.postMessage(request);
  }

  destroy(): void {
    this.worker.terminate();
  }
}
