import { describe, expect, it, vi } from 'vitest';
import { TERRARIUM_TILE_SIZE, type TileCoord } from '../../physics';
import { TerrariumTileCache, type TileLoader } from '../../workers/tileCache';

function makeTile(elevation: number): Float32Array {
  return new Float32Array(TERRARIUM_TILE_SIZE * TERRARIUM_TILE_SIZE).fill(elevation);
}

describe('TerrariumTileCache', () => {
  it('evicts the least-recently-used tile when maxEntries is exceeded', async () => {
    const loader = vi.fn<TileLoader>(async (_z, x) => makeTile(x * 100));
    const cache = new TerrariumTileCache(loader, { maxEntries: 3 });

    await cache.loadTile(8, 1, 1);
    await cache.loadTile(8, 2, 1);
    await cache.loadTile(8, 3, 1);
    expect(cache.size).toBe(3);

    // Touch tile 1 so tile 2 becomes least recently used.
    expect(cache.getCached(8, 1, 1)?.[0]).toBe(100);

    await cache.loadTile(8, 4, 1);
    expect(cache.size).toBe(3);
    expect(cache.has(8, 1, 1)).toBe(true);
    expect(cache.has(8, 2, 1)).toBe(false);
    expect(cache.has(8, 3, 1)).toBe(true);
    expect(cache.has(8, 4, 1)).toBe(true);
  });

  it('deduplicates concurrent in-flight requests for the same tile', async () => {
    const deferred: { resolve: (tile: Float32Array) => void } = {
      resolve: () => {
        throw new Error('Deferred resolver not initialized');
      },
    };
    const loader = vi.fn<TileLoader>(
      () =>
        new Promise<Float32Array>((resolve) => {
          deferred.resolve = resolve;
        }),
    );

    const cache = new TerrariumTileCache(loader, { maxEntries: 10, maxConcurrency: 6 });

    const requests = [
      cache.loadTile(9, 10, 20),
      cache.loadTile(9, 10, 20),
      cache.loadTile(9, 10, 20),
      cache.loadTile(9, 10, 20),
      cache.loadTile(9, 10, 20),
    ];

    await Promise.resolve();
    expect(loader).toHaveBeenCalledTimes(1);
    deferred.resolve(makeTile(3450));

    const results = await Promise.all(requests);
    expect(loader).toHaveBeenCalledTimes(1);
    for (const result of results) {
      expect(result.failed).toBe(false);
      expect(result.data[0]).toBe(3450);
    }
  });

  it('caps simultaneous tile fetches to maxConcurrency', async () => {
    let inFlightNow = 0;
    let maxObserved = 0;

    const loader = vi.fn<TileLoader>(async (_z, x) => {
      inFlightNow += 1;
      if (inFlightNow > maxObserved) {
        maxObserved = inFlightNow;
      }
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlightNow -= 1;
      return makeTile(x);
    });

    const cache = new TerrariumTileCache(loader, { maxEntries: 30, maxConcurrency: 4 });
    const tiles: TileCoord[] = Array.from({ length: 12 }, (_, idx) => ({
      z: 8,
      x: idx,
      y: 5,
    }));

    const stats = await cache.ensureTiles(tiles);
    expect(stats.fetched).toBe(12);
    expect(stats.errors).toBe(0);
    expect(stats.cancelled).toBe(false);
    expect(maxObserved).toBeLessThanOrEqual(4);
    expect(maxObserved).toBeGreaterThanOrEqual(2);
  });

  it('degrades gracefully on error without poisoning the LRU cache', async () => {
    let attempts = 0;
    const loader = vi.fn<TileLoader>(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('S3 transient error');
      }
      return makeTile(1234);
    });

    const cache = new TerrariumTileCache(loader, { maxEntries: 10 });
    const first = await cache.ensureTiles([{ z: 8, x: 7, y: 7 }]);
    expect(first.errors).toBe(1);
    expect(first.fetched).toBe(0);
    expect(cache.has(8, 7, 7)).toBe(false);

    // Retry succeeds cleanly and populates cache.
    const second = await cache.ensureTiles([{ z: 8, x: 7, y: 7 }]);
    expect(second.errors).toBe(0);
    expect(second.fetched).toBe(1);
    expect(cache.getCached(8, 7, 7)?.[0]).toBe(1234);
  });

  it('cancels queued tile fetches when shouldCancel flips true', async () => {
    let cancelled = false;
    const loader = vi.fn<TileLoader>(async (_z, x) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      cancelled = true;
      return makeTile(x);
    });

    const cache = new TerrariumTileCache(loader, { maxEntries: 20, maxConcurrency: 2 });
    const tiles: TileCoord[] = Array.from({ length: 10 }, (_, idx) => ({
      z: 8,
      x: idx,
      y: 2,
    }));

    const stats = await cache.ensureTiles(tiles, {
      shouldCancel: () => cancelled,
    });
    expect(stats.cancelled).toBe(true);
    expect(loader.mock.calls.length).toBeLessThan(10);
  });

  it('aborts and records an error when a tile exceeds timeoutMs', async () => {
    const loader = vi.fn<TileLoader>(
      (_z, _x, _y, signal) =>
        new Promise<Float32Array>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            reject(new Error('Aborted due to timeout'));
          });
        }),
    );

    const cache = new TerrariumTileCache(loader, { timeoutMs: 50 });
    const result = await cache.loadTile(8, 1, 2);
    expect(result.failed).toBe(true);
    expect(result.data[0]).toBe(0);
    expect(cache.has(8, 1, 2)).toBe(false);
  });
});
