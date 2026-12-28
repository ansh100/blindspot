import {
  decodeTerrariumRgbaTile,
  type DemTileSource,
  TERRARIUM_TILE_SIZE,
  terrariumTileUrl,
  type TileCoord,
  tileKey,
} from '../physics';

export type TileLoader = (
  z: number,
  x: number,
  y: number,
  signal: AbortSignal,
) => Promise<Float32Array>;

export interface TileBatchOptions {
  readonly shouldCancel?: () => boolean;
  readonly onProgress?: (completed: number, total: number) => void;
}

export interface TileBatchStats {
  readonly fetched: number;
  readonly cached: number;
  readonly errors: number;
  readonly cancelled: boolean;
}

export interface TileCacheConfig {
  readonly maxEntries?: number;
  readonly maxConcurrency?: number;
  readonly timeoutMs?: number;
}

export interface TileLoadResult {
  readonly data: Float32Array;
  readonly fromCache: boolean;
  readonly failed: boolean;
}

interface InternalLoadOutcome {
  readonly data: Float32Array;
  readonly failed: boolean;
}

const DEFAULT_MAX_ENTRIES = 150;
const DEFAULT_MAX_CONCURRENCY = 6;
const DEFAULT_TIMEOUT_MS = 12_000;

const ZERO_TILE = new Float32Array(TERRARIUM_TILE_SIZE * TERRARIUM_TILE_SIZE);

/**
 * Decoded Float32Array LRU cache for AWS Terrarium DEM tiles with:
 * - bounded memory (default 150 tiles ≈ 38 MB, safe for iOS Safari),
 * - in-flight request deduplication across overlapping radars/requests,
 * - concurrency cap for S3 tile fetches,
 * - per-tile abort timeout and graceful 0 m degradation without cache poisoning.
 */
export class TerrariumTileCache {
  private readonly loader: TileLoader;
  private readonly maxEntries: number;
  private readonly maxConcurrency: number;
  private readonly timeoutMs: number;
  private readonly cache = new Map<string, Float32Array>();
  private readonly inFlight = new Map<string, Promise<InternalLoadOutcome>>();
  private activeCount = 0;
  private readonly waitQueue: (() => void)[] = [];

  constructor(loader: TileLoader, config?: TileCacheConfig) {
    this.loader = loader;
    this.maxEntries = Math.max(1, Math.floor(config?.maxEntries ?? DEFAULT_MAX_ENTRIES));
    this.maxConcurrency = Math.max(1, Math.floor(config?.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY));
    this.timeoutMs = Math.max(50, Math.floor(config?.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  }

  get size(): number {
    return this.cache.size;
  }

  has(z: number, x: number, y: number): boolean {
    return this.cache.has(tileKey(z, x, y));
  }

  getCached(z: number, x: number, y: number): Float32Array | undefined {
    const key = tileKey(z, x, y);
    const existing = this.cache.get(key);
    if (!existing) {
      return undefined;
    }
    // Refresh recency in insertion-ordered Map (O(1) LRU touch).
    this.cache.delete(key);
    this.cache.set(key, existing);
    return existing;
  }

  private putCached(key: string, data: Float32Array): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, data);
  }

  private async acquireSlot(): Promise<void> {
    if (this.activeCount < this.maxConcurrency) {
      this.activeCount += 1;
      return;
    }
    await new Promise<void>((resolve) => {
      this.waitQueue.push(resolve);
    });
  }

  private releaseSlot(): void {
    const next = this.waitQueue.shift();
    if (next) {
      next();
      return;
    }
    this.activeCount = Math.max(0, this.activeCount - 1);
  }

  async loadTile(z: number, x: number, y: number): Promise<TileLoadResult> {
    const cached = this.getCached(z, x, y);
    if (cached) {
      return { data: cached, fromCache: true, failed: false };
    }

    const key = tileKey(z, x, y);
    const existingFlight = this.inFlight.get(key);
    if (existingFlight) {
      const outcome = await existingFlight;
      return { data: outcome.data, fromCache: false, failed: outcome.failed };
    }

    const promise = (async (): Promise<InternalLoadOutcome> => {
      await this.acquireSlot();
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => {
        controller.abort();
      }, this.timeoutMs);

      try {
        const data = await this.loader(z, x, y, controller.signal);
        this.putCached(key, data);
        return { data, failed: false };
      } catch {
        // Degrade gracefully to sea-level tile without poisoning LRU cache.
        return { data: ZERO_TILE, failed: true };
      } finally {
        clearTimeout(timeoutHandle);
        this.releaseSlot();
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, promise);
    const outcome = await promise;
    return { data: outcome.data, fromCache: false, failed: outcome.failed };
  }

  async ensureTiles(
    tiles: readonly TileCoord[],
    options?: TileBatchOptions,
  ): Promise<TileBatchStats> {
    const shouldCancel = options?.shouldCancel;
    const onProgress = options?.onProgress;

    const uniqueMap = new Map<string, TileCoord>();
    for (const tile of tiles) {
      const key = tileKey(tile.z, tile.x, tile.y);
      if (!uniqueMap.has(key)) {
        uniqueMap.set(key, tile);
      }
    }

    const uniqueTiles = Array.from(uniqueMap.values());
    const total = uniqueTiles.length;
    if (total === 0) {
      return { fetched: 0, cached: 0, errors: 0, cancelled: false };
    }

    let fetched = 0;
    let cached = 0;
    let errors = 0;
    let completed = 0;
    let cancelled = false;

    const toFetch: TileCoord[] = [];
    for (const tile of uniqueTiles) {
      if (this.getCached(tile.z, tile.x, tile.y)) {
        cached += 1;
        completed += 1;
      } else {
        toFetch.push(tile);
      }
    }

    if (onProgress && completed > 0) {
      onProgress(completed, total);
    }

    if (toFetch.length === 0) {
      return { fetched, cached, errors, cancelled };
    }

    let cursor = 0;
    const workerCount = Math.min(this.maxConcurrency, toFetch.length);

    const runLane = async (): Promise<void> => {
      while (cursor < toFetch.length) {
        if (shouldCancel?.()) {
          cancelled = true;
          return;
        }
        const idx = cursor;
        cursor += 1;
        const tile = toFetch[idx];
        if (!tile) {
          return;
        }
        const result = await this.loadTile(tile.z, tile.x, tile.y);
        if (shouldCancel?.()) {
          cancelled = true;
          return;
        }
        if (result.fromCache) {
          cached += 1;
        } else if (result.failed) {
          errors += 1;
        } else {
          fetched += 1;
        }
        completed += 1;
        onProgress?.(completed, total);
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runLane()));
    return { fetched, cached, errors, cancelled };
  }

  asDemTileSource(zoom: number): DemTileSource {
    return {
      zoom,
      tileSize: TERRARIUM_TILE_SIZE,
      getTile: (z: number, x: number, y: number): Float32Array | undefined =>
        this.getCached(z, x, y),
    };
  }

  clear(): void {
    this.cache.clear();
  }
}

/**
 * Browser / Web Worker Terrarium PNG loader using CORS fetch + createImageBitmap
 * + a single reusable OffscreenCanvas(256, 256). Always closes ImageBitmap to
 * prevent GPU memory leaks on iOS Safari.
 */
export function createBrowserTerrariumLoader(): TileLoader {
  let canvas: OffscreenCanvas | null = null;
  let context: OffscreenCanvasRenderingContext2D | null = null;

  const ensureContext = (): OffscreenCanvasRenderingContext2D => {
    if (!canvas) {
      canvas = new OffscreenCanvas(TERRARIUM_TILE_SIZE, TERRARIUM_TILE_SIZE);
    }
    if (!context) {
      context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) {
        throw new Error('Failed to acquire 2D OffscreenCanvas context for Terrarium decoding');
      }
    }
    return context;
  };

  return async (z: number, x: number, y: number, signal: AbortSignal): Promise<Float32Array> => {
    const url = terrariumTileUrl(z, x, y);
    const response = await fetch(url, { mode: 'cors', signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} fetching Terrarium tile ${z}/${x}/${y}`);
    }
    const blob = await response.blob();
    const bitmap = await createImageBitmap(blob);
    try {
      const ctx = ensureContext();
      ctx.clearRect(0, 0, TERRARIUM_TILE_SIZE, TERRARIUM_TILE_SIZE);
      ctx.drawImage(bitmap, 0, 0, TERRARIUM_TILE_SIZE, TERRARIUM_TILE_SIZE);
      const imageData = ctx.getImageData(0, 0, TERRARIUM_TILE_SIZE, TERRARIUM_TILE_SIZE);
      return decodeTerrariumRgbaTile(imageData.data, TERRARIUM_TILE_SIZE);
    } finally {
      bitmap.close();
    }
  };
}
