import {
  analyzeAttackPath,
  compositeViewsheds,
  computeRadarPolarViewshed,
  createDemElevationSampler,
  destinationPoint,
  effectiveRangeKmForRcs,
  getTilesForBounds,
  haversineDistanceMeters,
  type RadarPolarViewshed,
  runMonteCarloSimulation,
  selectDemZoom,
  type TileCoord,
  tileKey,
} from '../physics';
import type {
  DefendedTarget,
  GeoPoint,
  MonteCarloConfig,
  OverlayCorners,
  RadarSite,
  TargetProfile,
  ThreatProfile,
  ViewshedQuality,
  ViewshedStats,
  WorkerRequest,
  WorkerResponse,
} from '../types';
import type { TerrariumTileCache } from './tileCache';

export type WorkerPostMessage = (message: WorkerResponse, transfer?: Transferable[]) => void;

interface QualityProfile {
  readonly numRays: number;
  readonly numSteps: number;
  readonly maxDimension: number;
}

const QUALITY_PROFILES: Readonly<Record<ViewshedQuality, QualityProfile>> = {
  preview: {
    numRays: 180,
    numSteps: 120,
    maxDimension: 256,
  },
  full: {
    numRays: 360,
    numSteps: 220,
    maxDimension: 512,
  },
};

const MAX_POLAR_CACHE_ENTRIES = 64;
const MAX_CANCELLED_IDS_TRACKED = 128;

const EMPTY_CORNERS: OverlayCorners = [
  [0, 0],
  [0, 0],
  [0, 0],
  [0, 0],
];

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function buildPolarCacheKey(
  radar: RadarSite,
  target: TargetProfile,
  demZoom: number,
  quality: ViewshedQuality,
): string {
  return [
    radar.id,
    radar.position.lat.toFixed(5),
    radar.position.lng.toFixed(5),
    radar.refRangeKm,
    radar.maxInstrumentalRangeKm,
    radar.mountHeightMeters,
    radar.mountReference,
    radar.mastExtended40V6M ? 1 : 0,
    radar.sectorEnabled ? 1 : 0,
    radar.sectorWidthDeg,
    radar.sectorAzimuthDeg,
    target.altitudeMeters,
    target.altitudeReference,
    target.rcsM2,
    demZoom,
    quality,
  ].join('|');
}

function collectRequiredTiles(
  radars: readonly RadarSite[],
  targetRcsM2: number,
  demZoom: number,
): readonly TileCoord[] {
  const unique = new Map<string, TileCoord>();

  for (const radar of radars) {
    const rangeKm = effectiveRangeKmForRcs(
      radar.refRangeKm,
      targetRcsM2,
      radar.maxInstrumentalRangeKm,
    );
    const rangeM = rangeKm * 1000;
    if (rangeM <= 0) {
      continue;
    }

    let minLat = radar.position.lat;
    let maxLat = radar.position.lat;
    let minLng = radar.position.lng;
    let maxLng = radar.position.lng;

    for (let i = 0; i < 8; i++) {
      const probe = destinationPoint(radar.position, i * 45, rangeM);
      if (probe.lat < minLat) minLat = probe.lat;
      if (probe.lat > maxLat) maxLat = probe.lat;
      if (probe.lng < minLng) minLng = probe.lng;
      if (probe.lng > maxLng) maxLng = probe.lng;
    }

    const tiles = getTilesForBounds(
      { lat: minLat - 0.05, lng: minLng - 0.05 },
      { lat: maxLat + 0.05, lng: maxLng + 0.05 },
      demZoom,
    );
    for (const tile of tiles) {
      const key = tileKey(tile.z, tile.x, tile.y);
      if (!unique.has(key)) {
        unique.set(key, tile);
      }
    }
  }

  return Array.from(unique.values());
}

function collectPathRequiredTiles(
  waypoints: readonly GeoPoint[],
  radars: readonly RadarSite[],
  targetRcsM2: number,
  demZoom: number,
): readonly TileCoord[] {
  if (waypoints.length === 0) {
    return [];
  }

  let minLat = Number.POSITIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  let minLng = Number.POSITIVE_INFINITY;
  let maxLng = Number.NEGATIVE_INFINITY;

  for (const wp of waypoints) {
    if (wp.lat < minLat) minLat = wp.lat;
    if (wp.lat > maxLat) maxLat = wp.lat;
    if (wp.lng < minLng) minLng = wp.lng;
    if (wp.lng > maxLng) maxLng = wp.lng;
  }

  // Include enabled radars that could plausibly reach any waypoint along the route.
  for (const radar of radars) {
    if (!radar.enabled) continue;
    const rangeM =
      effectiveRangeKmForRcs(radar.refRangeKm, targetRcsM2, radar.maxInstrumentalRangeKm) *
      1000;
    if (rangeM <= 0) continue;

    let nearRoute = false;
    for (const wp of waypoints) {
      if (haversineDistanceMeters(radar.position, wp) <= rangeM * 1.25) {
        nearRoute = true;
        break;
      }
    }
    if (!nearRoute) continue;

    if (radar.position.lat < minLat) minLat = radar.position.lat;
    if (radar.position.lat > maxLat) maxLat = radar.position.lat;
    if (radar.position.lng < minLng) minLng = radar.position.lng;
    if (radar.position.lng > maxLng) maxLng = radar.position.lng;
  }

  if (!Number.isFinite(minLat) || !Number.isFinite(maxLat)) {
    return [];
  }

  return getTilesForBounds(
    { lat: minLat - 0.05, lng: minLng - 0.05 },
    { lat: maxLat + 0.05, lng: maxLng + 0.05 },
    demZoom,
  );
}

/**
 * Pure coordinator for the viewshed, attack-path & Monte Carlo Web Worker (injectable
 * cache and postMessage so stale requestId cancellation, zero-copy Transferables,
 * polar caching, route evaluation, and Monte Carlo batches are unit-testable in Vitest).
 */
export class ViewshedWorkerEngine {
  private readonly tileCache: TerrariumTileCache;
  private readonly postMessage: WorkerPostMessage;
  private readonly polarCache = new Map<string, RadarPolarViewshed>();
  private readonly cancelledViewshedIds = new Set<number>();
  private readonly cancelledPathIds = new Set<number>();
  private readonly cancelledSimIds = new Set<number>();
  private latestViewshedRequestId = 0;
  private latestPathRequestId = 0;
  private latestSimRequestId = 0;

  constructor(tileCache: TerrariumTileCache, postMessage: WorkerPostMessage) {
    this.tileCache = tileCache;
    this.postMessage = postMessage;
  }

  private trackCancelled(set: Set<number>, requestId: number): void {
    set.add(requestId);
    if (set.size > MAX_CANCELLED_IDS_TRACKED) {
      const oldest = set.values().next().value;
      if (oldest !== undefined) {
        set.delete(oldest);
      }
    }
  }

  private isViewshedStale(requestId: number): boolean {
    return (
      requestId !== this.latestViewshedRequestId ||
      this.cancelledViewshedIds.has(requestId)
    );
  }

  private isPathStale(requestId: number): boolean {
    return (
      requestId !== this.latestPathRequestId ||
      this.cancelledPathIds.has(requestId)
    );
  }

  private isSimStale(requestId: number): boolean {
    return (
      requestId !== this.latestSimRequestId ||
      this.cancelledSimIds.has(requestId)
    );
  }

  private getPolarCached(key: string): RadarPolarViewshed | undefined {
    const existing = this.polarCache.get(key);
    if (!existing) {
      return undefined;
    }
    this.polarCache.delete(key);
    this.polarCache.set(key, existing);
    return existing;
  }

  private putPolarCached(key: string, polar: RadarPolarViewshed): void {
    if (this.polarCache.has(key)) {
      this.polarCache.delete(key);
    } else if (this.polarCache.size >= MAX_POLAR_CACHE_ENTRIES) {
      const oldestKey = this.polarCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.polarCache.delete(oldestKey);
      }
    }
    this.polarCache.set(key, polar);
  }

  async handleMessage(request: WorkerRequest): Promise<void> {
    if (request.type === 'CLEAR_CACHE') {
      this.tileCache.clear();
      this.polarCache.clear();
      return;
    }

    if (request.type === 'CANCEL') {
      if (request.channel === 'viewshed' || request.channel === 'all') {
        this.trackCancelled(this.cancelledViewshedIds, request.requestId);
      }
      if (request.channel === 'path' || request.channel === 'all') {
        this.trackCancelled(this.cancelledPathIds, request.requestId);
      }
      if (request.channel === 'simulation' || request.channel === 'all') {
        this.trackCancelled(this.cancelledSimIds, request.requestId);
      }
      return;
    }

    if (request.type === 'ANALYZE_PATH') {
      await this.analyzePath(
        request.requestId,
        request.radars,
        request.target,
        request.threat,
        request.waypoints,
      );
      return;
    }

    if (request.type === 'RUN_MONTE_CARLO') {
      await this.runMonteCarlo(
        request.requestId,
        request.radars,
        request.target,
        request.threat,
        request.waypoints,
        request.defendedTarget,
        request.config,
      );
      return;
    }

    await this.computeViewshed(
      request.requestId,
      request.radars,
      request.target,
      request.quality,
    );
  }

  private async runMonteCarlo(
    requestId: number,
    radars: readonly RadarSite[],
    target: TargetProfile,
    threat: ThreatProfile,
    waypoints: readonly GeoPoint[],
    defendedTarget: DefendedTarget | null,
    config: MonteCarloConfig,
  ): Promise<void> {
    if (requestId < this.latestSimRequestId || this.cancelledSimIds.has(requestId)) {
      this.postMessage({ type: 'CANCELLED', requestId, channel: 'simulation' });
      return;
    }

    this.latestSimRequestId = requestId;

    try {
      const enabledRadars = radars.filter(
        (r) =>
          r.enabled &&
          effectiveRangeKmForRcs(r.refRangeKm, target.rcsM2, r.maxInstrumentalRangeKm) > 0,
      );
      const maxRangeKm =
        enabledRadars.length > 0
          ? Math.max(
              ...enabledRadars.map((r) =>
                effectiveRangeKmForRcs(r.refRangeKm, target.rcsM2, r.maxInstrumentalRangeKm),
              ),
            )
          : 100;
      const demZoom = selectDemZoom(maxRangeKm);

      const tiles = collectPathRequiredTiles(waypoints, enabledRadars, target.rcsM2, demZoom);
      const batch = await this.tileCache.ensureTiles(tiles, {
        shouldCancel: () => this.isSimStale(requestId),
      });

      if (this.isSimStale(requestId) || batch.cancelled) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'simulation' });
        return;
      }

      const sampler = createDemElevationSampler(this.tileCache.asDemTileSource(demZoom));
      const result = runMonteCarloSimulation(
        waypoints,
        radars,
        target,
        threat,
        defendedTarget,
        config,
        sampler,
        {
          shouldCancel: () => this.isSimStale(requestId),
          onProgress: (completed, total) => {
            if (!this.isSimStale(requestId)) {
              this.postMessage({
                type: 'PROGRESS',
                requestId,
                channel: 'simulation',
                stage: 'simulating',
                completed,
                total,
              });
            }
          },
        },
      );

      if (!result || this.isSimStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'simulation' });
        return;
      }

      this.postMessage({
        type: 'SIMULATION_RESULT',
        requestId,
        result,
      });
    } catch (error) {
      if (this.isSimStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'simulation' });
        return;
      }
      const message = error instanceof Error ? error.message : 'Monte Carlo simulation failed';
      this.postMessage({
        type: 'ERROR',
        requestId,
        channel: 'simulation',
        message,
        recoverable: true,
      });
    }
  }

  private async analyzePath(
    requestId: number,
    radars: readonly RadarSite[],
    target: TargetProfile,
    threat: ThreatProfile,
    waypoints: readonly GeoPoint[],
  ): Promise<void> {
    if (requestId < this.latestPathRequestId || this.cancelledPathIds.has(requestId)) {
      this.postMessage({ type: 'CANCELLED', requestId, channel: 'path' });
      return;
    }

    this.latestPathRequestId = requestId;

    try {
      const enabledRadars = radars.filter(
        (r) =>
          r.enabled &&
          effectiveRangeKmForRcs(r.refRangeKm, target.rcsM2, r.maxInstrumentalRangeKm) > 0,
      );
      const maxRangeKm =
        enabledRadars.length > 0
          ? Math.max(
              ...enabledRadars.map((r) =>
                effectiveRangeKmForRcs(r.refRangeKm, target.rcsM2, r.maxInstrumentalRangeKm),
              ),
            )
          : 100;
      const demZoom = selectDemZoom(maxRangeKm);

      const tiles = collectPathRequiredTiles(waypoints, enabledRadars, target.rcsM2, demZoom);
      const batch = await this.tileCache.ensureTiles(tiles, {
        shouldCancel: () => this.isPathStale(requestId),
      });

      if (this.isPathStale(requestId) || batch.cancelled) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'path' });
        return;
      }

      const sampler = createDemElevationSampler(this.tileCache.asDemTileSource(demZoom));
      const analysis = analyzeAttackPath(waypoints, radars, target, threat, sampler, {
        sampleCount: 300,
        shouldCancel: () => this.isPathStale(requestId),
      });

      if (!analysis || this.isPathStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'path' });
        return;
      }

      this.postMessage({
        type: 'PATH_RESULT',
        requestId,
        analysis,
      });
    } catch (error) {
      if (this.isPathStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'path' });
        return;
      }
      const message = error instanceof Error ? error.message : 'Attack path analysis failed';
      this.postMessage({
        type: 'ERROR',
        requestId,
        channel: 'path',
        message,
        recoverable: true,
      });
    }
  }

  private async computeViewshed(
    requestId: number,
    radars: readonly RadarSite[],
    target: TargetProfile,
    quality: ViewshedQuality,
  ): Promise<void> {
    if (requestId < this.latestViewshedRequestId || this.cancelledViewshedIds.has(requestId)) {
      this.postMessage({ type: 'CANCELLED', requestId, channel: 'viewshed' });
      return;
    }

    this.latestViewshedRequestId = requestId;
    const startMs = nowMs();

    try {
      const activeRadars = radars.filter(
        (radar) =>
          radar.enabled &&
          effectiveRangeKmForRcs(
            radar.refRangeKm,
            target.rcsM2,
            radar.maxInstrumentalRangeKm,
          ) > 0,
      );

      if (activeRadars.length === 0) {
        const emptyBuffer = new ArrayBuffer(0);
        const stats: ViewshedStats = {
          activeRadarCount: 0,
          demZoom: 9,
          computeTimeMs: Math.round(nowMs() - startMs),
          tilesFetched: 0,
          tilesCached: 0,
          tileErrors: 0,
          coverageAreaKm2: 0,
          overlapAreaKm2: 0,
          brochureAreaKm2: 0,
          coverageVsBrochurePct: 0,
          siteGroundElevationsM: {},
        };
        this.postMessage(
          {
            type: 'VIEWSHED_RESULT',
            requestId,
            quality,
            width: 0,
            height: 0,
            bounds: EMPTY_CORNERS,
            rgbaBuffer: emptyBuffer,
            stats,
          },
          [emptyBuffer],
        );
        return;
      }

      const maxRangeKm = Math.max(
        ...activeRadars.map((radar) =>
          effectiveRangeKmForRcs(
            radar.refRangeKm,
            target.rcsM2,
            radar.maxInstrumentalRangeKm,
          ),
        ),
      );
      const demZoom = selectDemZoom(maxRangeKm);
      const tiles = collectRequiredTiles(activeRadars, target.rcsM2, demZoom);

      const batchStats = await this.tileCache.ensureTiles(tiles, {
        shouldCancel: () => this.isViewshedStale(requestId),
        onProgress: (completed, total) => {
          if (!this.isViewshedStale(requestId)) {
            this.postMessage({
              type: 'PROGRESS',
              requestId,
              channel: 'viewshed',
              stage: 'fetching_tiles',
              completed,
              total,
            });
          }
        },
      });

      if (this.isViewshedStale(requestId) || batchStats.cancelled) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'viewshed' });
        return;
      }

      const profile = QUALITY_PROFILES[quality];
      const sampler = createDemElevationSampler(this.tileCache.asDemTileSource(demZoom));
      const polars: RadarPolarViewshed[] = [];
      const siteGroundElevationsM: Record<string, number> = {};

      for (let i = 0; i < activeRadars.length; i++) {
        if (this.isViewshedStale(requestId)) {
          this.postMessage({ type: 'CANCELLED', requestId, channel: 'viewshed' });
          return;
        }

        const radar = activeRadars[i];
        if (!radar) {
          continue;
        }

        this.postMessage({
          type: 'PROGRESS',
          requestId,
          channel: 'viewshed',
          stage: 'raycasting',
          completed: i,
          total: activeRadars.length,
        });

        const polarKey = buildPolarCacheKey(radar, target, demZoom, quality);
        let polar = batchStats.errors === 0 ? this.getPolarCached(polarKey) : undefined;

        if (!polar) {
          const computed = computeRadarPolarViewshed(radar, target, sampler, {
            numRays: profile.numRays,
            numSteps: profile.numSteps,
            shouldCancel: () => this.isViewshedStale(requestId),
          });
          if (!computed) {
            this.postMessage({ type: 'CANCELLED', requestId, channel: 'viewshed' });
            return;
          }
          polar = computed;
          if (batchStats.errors === 0) {
            this.putPolarCached(polarKey, polar);
          }
        }

        polars.push(polar);
        siteGroundElevationsM[radar.id] = Math.round(polar.groundElevationM);
      }

      if (this.isViewshedStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'viewshed' });
        return;
      }

      this.postMessage({
        type: 'PROGRESS',
        requestId,
        channel: 'viewshed',
        stage: 'compositing',
        completed: 0,
        total: 1,
      });

      const composite = compositeViewsheds(polars, profile.maxDimension, () =>
        this.isViewshedStale(requestId),
      );
      if (!composite || this.isViewshedStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'viewshed' });
        return;
      }

      const bounds: OverlayCorners = composite.bounds
        ? [
            [composite.bounds.northWest.lng, composite.bounds.northWest.lat],
            [composite.bounds.northEast.lng, composite.bounds.northEast.lat],
            [composite.bounds.southEast.lng, composite.bounds.southEast.lat],
            [composite.bounds.southWest.lng, composite.bounds.southWest.lat],
          ]
        : EMPTY_CORNERS;

      const rgba = composite.rgba;
      const rgbaBuffer =
        rgba.byteOffset === 0 && rgba.byteLength === rgba.buffer.byteLength
          ? (rgba.buffer as ArrayBuffer)
          : rgba.slice().buffer;

      const stats: ViewshedStats = {
        activeRadarCount: activeRadars.length,
        demZoom,
        computeTimeMs: Math.round(nowMs() - startMs),
        tilesFetched: batchStats.fetched,
        tilesCached: batchStats.cached,
        tileErrors: batchStats.errors,
        coverageAreaKm2: Math.round(composite.coverageAreaKm2),
        overlapAreaKm2: Math.round(composite.overlapAreaKm2),
        brochureAreaKm2: Math.round(composite.brochureAreaKm2),
        coverageVsBrochurePct: Number(composite.coverageVsBrochurePct.toFixed(1)),
        siteGroundElevationsM,
      };

      this.postMessage(
        {
          type: 'VIEWSHED_RESULT',
          requestId,
          quality,
          width: composite.width,
          height: composite.height,
          bounds,
          rgbaBuffer,
          stats,
        },
        [rgbaBuffer],
      );
    } catch (error) {
      if (this.isViewshedStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'viewshed' });
        return;
      }
      const message = error instanceof Error ? error.message : 'Viewshed worker computation failed';
      this.postMessage({
        type: 'ERROR',
        requestId,
        channel: 'viewshed',
        message,
        recoverable: true,
      });
    }
  }
}
