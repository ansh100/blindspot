import {
  compositeViewsheds,
  computeRadarPolarViewshed,
  createDemElevationSampler,
  destinationPoint,
  effectiveRangeKmForRcs,
  getTilesForBounds,
  type RadarPolarViewshed,
  selectDemZoom,
  type TileCoord,
  tileKey,
} from '../physics';
import type {
  OverlayCorners,
  RadarSite,
  TargetProfile,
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

    // Add slight tile-sampling margin for bilinear edge lookups.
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

/**
 * Pure coordinator for the viewshed Web Worker (injectable cache and postMessage
 * so stale requestId cancellation, zero-copy Transferables, and polar caching are
 * directly unit-testable in Vitest).
 */
export class ViewshedWorkerEngine {
  private readonly tileCache: TerrariumTileCache;
  private readonly postMessage: WorkerPostMessage;
  private readonly polarCache = new Map<string, RadarPolarViewshed>();
  private readonly cancelledRequestIds = new Set<number>();
  private latestViewshedRequestId = 0;

  constructor(tileCache: TerrariumTileCache, postMessage: WorkerPostMessage) {
    this.tileCache = tileCache;
    this.postMessage = postMessage;
  }

  private markCancelled(requestId: number): void {
    this.cancelledRequestIds.add(requestId);
    if (this.cancelledRequestIds.size > MAX_CANCELLED_IDS_TRACKED) {
      const oldest = this.cancelledRequestIds.values().next().value;
      if (oldest !== undefined) {
        this.cancelledRequestIds.delete(oldest);
      }
    }
  }

  private isStale(requestId: number): boolean {
    return (
      requestId !== this.latestViewshedRequestId ||
      this.cancelledRequestIds.has(requestId)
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
        this.markCancelled(request.requestId);
      }
      return;
    }

    if (request.type === 'ANALYZE_PATH') {
      this.postMessage({
        type: 'ERROR',
        requestId: request.requestId,
        channel: 'path',
        message: 'Path analysis arrives in Milestone 5.',
        recoverable: true,
      });
      return;
    }

    await this.computeViewshed(
      request.requestId,
      request.radars,
      request.target,
      request.quality,
    );
  }

  private async computeViewshed(
    requestId: number,
    radars: readonly RadarSite[],
    target: TargetProfile,
    quality: ViewshedQuality,
  ): Promise<void> {
    if (requestId < this.latestViewshedRequestId || this.cancelledRequestIds.has(requestId)) {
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
        shouldCancel: () => this.isStale(requestId),
        onProgress: (completed, total) => {
          if (!this.isStale(requestId)) {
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

      if (this.isStale(requestId) || batchStats.cancelled) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'viewshed' });
        return;
      }

      const profile = QUALITY_PROFILES[quality];
      const sampler = createDemElevationSampler(this.tileCache.asDemTileSource(demZoom));
      const polars: RadarPolarViewshed[] = [];
      const siteGroundElevationsM: Record<string, number> = {};

      for (let i = 0; i < activeRadars.length; i++) {
        if (this.isStale(requestId)) {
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
            shouldCancel: () => this.isStale(requestId),
          });
          if (!computed) {
            this.postMessage({ type: 'CANCELLED', requestId, channel: 'viewshed' });
            return;
          }
          polar = computed;
          // Only cache clean DEM results so failed tiles can recover on retry.
          if (batchStats.errors === 0) {
            this.putPolarCached(polarKey, polar);
          }
        }

        polars.push(polar);
        siteGroundElevationsM[radar.id] = Math.round(polar.groundElevationM);
      }

      if (this.isStale(requestId)) {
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
        this.isStale(requestId),
      );
      if (!composite || this.isStale(requestId)) {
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
      if (this.isStale(requestId)) {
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
