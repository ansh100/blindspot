import { describe, expect, it, vi } from 'vitest';
import { createRadarFromPreset, THREAT_PRESETS } from '../../data';
import { destinationPoint, TERRARIUM_TILE_SIZE } from '../../physics';
import type { TargetProfile, WorkerResponse } from '../../types';
import { TerrariumTileCache, type TileLoader } from '../../workers/tileCache';
import { ViewshedWorkerEngine } from '../../workers/viewshedEngine';

const TARGET: TargetProfile = {
  altitudeMeters: 500,
  altitudeReference: 'agl',
  rcsM2: 1.0,
  rcsPresetId: 'reference_1m2',
};

function makeUniformTile(meters: number): Float32Array {
  return new Float32Array(TERRARIUM_TILE_SIZE * TERRARIUM_TILE_SIZE).fill(meters);
}

describe('ViewshedWorkerEngine', () => {
  it('cancels stale requestId when a newer request arrives before completion', async () => {
    const deferredResolvers: (() => void)[] = [];
    const loader = vi.fn<TileLoader>(
      () =>
        new Promise<Float32Array>((resolve) => {
          deferredResolvers.push(() => resolve(makeUniformTile(1500)));
        }),
    );

    const posted: WorkerResponse[] = [];
    const cache = new TerrariumTileCache(loader, { maxConcurrency: 4 });
    const engine = new ViewshedWorkerEngine(cache, (msg) => {
      posted.push(msg);
    });

    const radar = createRadarFromPreset('pantsir_shorad', { lat: 34.0, lng: 78.0 }, 'r1', {
      refRangeKm: 20,
      maxInstrumentalRangeKm: 25,
    });

    const job1 = engine.handleMessage({
      type: 'COMPUTE_VIEWSHED',
      requestId: 1,
      radars: [radar],
      target: TARGET,
      quality: 'preview',
    });

    // Wait a tick so job1 starts fetching tiles, then supersede with requestId 2.
    await Promise.resolve();
    const job2 = engine.handleMessage({
      type: 'COMPUTE_VIEWSHED',
      requestId: 2,
      radars: [radar],
      target: TARGET,
      quality: 'preview',
    });

    await Promise.resolve();
    while (deferredResolvers.length > 0) {
      deferredResolvers.shift()?.();
    }

    await Promise.all([job1, job2]);

    const job1Results = posted.filter((m) => m.type === 'VIEWSHED_RESULT' && m.requestId === 1);
    const job1Cancelled = posted.filter((m) => m.type === 'CANCELLED' && m.requestId === 1);
    const job2Results = posted.filter((m) => m.type === 'VIEWSHED_RESULT' && m.requestId === 2);

    expect(job1Results).toHaveLength(0);
    expect(job1Cancelled).toHaveLength(1);
    expect(job2Results).toHaveLength(1);
  });

  it('respects explicit CANCEL messages', async () => {
    const loader = vi.fn<TileLoader>(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return makeUniformTile(500);
    });

    const posted: WorkerResponse[] = [];
    const cache = new TerrariumTileCache(loader);
    const engine = new ViewshedWorkerEngine(cache, (msg) => posted.push(msg));
    const radar = createRadarFromPreset('pantsir_shorad', { lat: 34.0, lng: 78.0 }, 'r1', {
      refRangeKm: 20,
      maxInstrumentalRangeKm: 25,
    });

    const job = engine.handleMessage({
      type: 'COMPUTE_VIEWSHED',
      requestId: 10,
      radars: [radar],
      target: TARGET,
      quality: 'preview',
    });
    await engine.handleMessage({
      type: 'CANCEL',
      requestId: 10,
      channel: 'viewshed',
    });
    await job;

    expect(posted.some((m) => m.type === 'CANCELLED' && m.requestId === 10)).toBe(true);
    expect(posted.some((m) => m.type === 'VIEWSHED_RESULT' && m.requestId === 10)).toBe(false);
  });

  it('transfers RGBA ArrayBuffer zero-copy and reports site DEM elevations', async () => {
    const loader = vi.fn<TileLoader>(async () => makeUniformTile(3250));
    const calls: { readonly msg: WorkerResponse; readonly transfer?: Transferable[] }[] = [];

    const cache = new TerrariumTileCache(loader);
    const engine = new ViewshedWorkerEngine(cache, (msg, transfer) => {
      calls.push({ msg, transfer });
    });

    const radar = createRadarFromPreset('pantsir_shorad', { lat: 34.0, lng: 78.0 }, 'leh-1', {
      refRangeKm: 20,
      maxInstrumentalRangeKm: 25,
    });

    await engine.handleMessage({
      type: 'COMPUTE_VIEWSHED',
      requestId: 5,
      radars: [radar],
      target: TARGET,
      quality: 'preview',
    });

    const resultCall = calls.find((c) => c.msg.type === 'VIEWSHED_RESULT');
    expect(resultCall).toBeDefined();
    if (!resultCall || resultCall.msg.type !== 'VIEWSHED_RESULT') {
      return;
    }

    expect(resultCall.msg.width).toBeGreaterThan(0);
    expect(resultCall.msg.height).toBeGreaterThan(0);
    expect(resultCall.msg.rgbaBuffer.byteLength).toBe(
      resultCall.msg.width * resultCall.msg.height * 4,
    );
    expect(resultCall.transfer).toEqual([resultCall.msg.rgbaBuffer]);
    expect(resultCall.msg.stats.siteGroundElevationsM['leh-1']).toBe(3250);
    expect(resultCall.msg.stats.coverageAreaKm2).toBeGreaterThan(1000);
  });

  it('handles all disabled radars cleanly with an empty transferred buffer', async () => {
    const loader = vi.fn<TileLoader>(async () => makeUniformTile(0));
    const calls: { readonly msg: WorkerResponse; readonly transfer?: Transferable[] }[] = [];
    const engine = new ViewshedWorkerEngine(new TerrariumTileCache(loader), (msg, transfer) => {
      calls.push({ msg, transfer });
    });

    const disabledRadar = createRadarFromPreset('s400', { lat: 34.0, lng: 78.0 }, 'off-1', {
      enabled: false,
    });

    await engine.handleMessage({
      type: 'COMPUTE_VIEWSHED',
      requestId: 1,
      radars: [disabledRadar],
      target: TARGET,
      quality: 'preview',
    });

    const resultCall = calls.find((c) => c.msg.type === 'VIEWSHED_RESULT');
    expect(resultCall).toBeDefined();
    if (!resultCall || resultCall.msg.type !== 'VIEWSHED_RESULT') {
      return;
    }
    expect(resultCall.msg.width).toBe(0);
    expect(resultCall.msg.height).toBe(0);
    expect(resultCall.msg.rgbaBuffer.byteLength).toBe(0);
    expect(loader).not.toHaveBeenCalled();
  });

  it('evaluates ANALYZE_PATH reusing cached tiles and cancels stale path requestIds independently', async () => {
    const deferredResolvers: (() => void)[] = [];
    const loader = vi.fn<TileLoader>(
      () =>
        new Promise<Float32Array>((resolve) => {
          deferredResolvers.push(() => resolve(makeUniformTile(200)));
        }),
    );

    const posted: WorkerResponse[] = [];
    const cache = new TerrariumTileCache(loader, { maxConcurrency: 4 });
    const engine = new ViewshedWorkerEngine(cache, (msg) => {
      posted.push(msg);
    });

    const origin = { lat: 34.0, lng: 78.0 };
    const radar = createRadarFromPreset('s400', origin, 'sam-1', {
      refRangeKm: 100,
      maxInstrumentalRangeKm: 120,
    });
    const waypoints = [
      destinationPoint(origin, 270, 25_000),
      destinationPoint(origin, 90, 25_000),
    ];

    const p1 = engine.handleMessage({
      type: 'ANALYZE_PATH',
      requestId: 1,
      radars: [radar],
      target: TARGET,
      threat: THREAT_PRESETS.cruise_missile,
      waypoints,
    });

    await Promise.resolve();
    const p2 = engine.handleMessage({
      type: 'ANALYZE_PATH',
      requestId: 2,
      radars: [radar],
      target: TARGET,
      threat: THREAT_PRESETS.cruise_missile,
      waypoints,
    });

    await Promise.resolve();
    while (deferredResolvers.length > 0) {
      while (deferredResolvers.length > 0) {
        deferredResolvers.shift()?.();
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    await Promise.all([p1, p2]);

    expect(posted.some((m) => m.type === 'CANCELLED' && m.channel === 'path' && m.requestId === 1)).toBe(true);
    expect(posted.some((m) => m.type === 'PATH_RESULT' && m.requestId === 1)).toBe(false);

    const pathResult = posted.find((m) => m.type === 'PATH_RESULT' && m.requestId === 2);
    expect(pathResult).toBeDefined();
    if (!pathResult || pathResult.type !== 'PATH_RESULT') return;
    expect(pathResult.analysis.samples.length).toBe(300);
    expect(pathResult.analysis.verdict.level).toBe('intercepted');
  });

  it('runs RUN_MONTE_CARLO off-thread and cancels stale simulation requestIds cleanly', async () => {
    const deferredResolvers: (() => void)[] = [];
    const loader = vi.fn<TileLoader>(
      () =>
        new Promise<Float32Array>((resolve) => {
          deferredResolvers.push(() => resolve(makeUniformTile(200)));
        }),
    );

    const posted: WorkerResponse[] = [];
    const cache = new TerrariumTileCache(loader, { maxConcurrency: 4 });
    const engine = new ViewshedWorkerEngine(cache, (msg) => {
      posted.push(msg);
    });

    const origin = { lat: 30.3681, lng: 76.8167 };
    const radar = createRadarFromPreset('s400', origin, 'sam-sim', {
      refRangeKm: 120,
      maxInstrumentalRangeKm: 150,
    });
    const waypoints = [destinationPoint(origin, 270, 45_000), origin];
    const config = {
      trials: 100 as const,
      seed: 4242,
      raidSize: 2,
      decoyCount: 0,
      arrivalMode: 'simultaneous_salvo' as const,
      staggerIntervalSec: 12,
      doctrine: 'shoot_shoot_look' as const,
      enforceKeepOut: false,
    };

    const s1 = engine.handleMessage({
      type: 'RUN_MONTE_CARLO',
      requestId: 1,
      radars: [radar],
      target: TARGET,
      threat: THREAT_PRESETS.cruise_missile,
      waypoints,
      defendedTarget: null,
      config,
    });

    await Promise.resolve();
    const s2 = engine.handleMessage({
      type: 'RUN_MONTE_CARLO',
      requestId: 2,
      radars: [radar],
      target: TARGET,
      threat: THREAT_PRESETS.cruise_missile,
      waypoints,
      defendedTarget: null,
      config,
    });

    await Promise.resolve();
    while (deferredResolvers.length > 0) {
      while (deferredResolvers.length > 0) {
        deferredResolvers.shift()?.();
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    await Promise.all([s1, s2]);

    expect(
      posted.some((m) => m.type === 'CANCELLED' && m.channel === 'simulation' && m.requestId === 1),
    ).toBe(true);
    expect(posted.some((m) => m.type === 'SIMULATION_RESULT' && m.requestId === 1)).toBe(false);

    const simRes = posted.find((m) => m.type === 'SIMULATION_RESULT' && m.requestId === 2);
    expect(simRes).toBeDefined();
    if (!simRes || simRes.type !== 'SIMULATION_RESULT') return;
    expect(simRes.result.trials).toBe(100);
    expect(simRes.result.totalRealWeapons).toBe(200);
    expect(simRes.result.totalKills).toBeGreaterThan(100);
  });

  it('runs COMPUTE_VULNERABILITY_ROSE & OPTIMIZE_GAP_FILLER off-thread with independent requestId cancellation', async () => {
    const deferredResolvers: (() => void)[] = [];
    const loader = vi.fn<TileLoader>(
      () =>
        new Promise<Float32Array>((resolve) => {
          deferredResolvers.push(() => resolve(makeUniformTile(450)));
        }),
    );

    const posted: WorkerResponse[] = [];
    const cache = new TerrariumTileCache(loader, { maxConcurrency: 6 });
    const engine = new ViewshedWorkerEngine(cache, (msg) => {
      posted.push(msg);
    });

    const targetPos = { lat: 30.3681, lng: 76.8167 };
    const defendedTarget = {
      id: 'ambala-test',
      name: 'Ambala AFS',
      category: 'airbase' as const,
      side: 'blue' as const,
      sector: 'northern_western' as const,
      defenderFaction: 'india' as const,
      region: 'india_defense' as const,
      position: targetPos,
      keepOutRadiusKm: 15,
      hardening: 'hardened' as const,
      leakersToNeutralize: 4,
      notes: 'Test asset',
    };
    const radar = createRadarFromPreset('kusha_m2', targetPos, 'kusha-1');

    const r1 = engine.handleMessage({
      type: 'COMPUTE_VULNERABILITY_ROSE',
      requestId: 11,
      radars: [radar],
      target: TARGET,
      threat: THREAT_PRESETS.cruise_missile,
      defendedTarget,
      corridorLengthKm: 120,
      enforceKeepOut: true,
      networkedIaccs: false,
    });

    await Promise.resolve();
    const r2 = engine.handleMessage({
      type: 'COMPUTE_VULNERABILITY_ROSE',
      requestId: 12,
      radars: [radar],
      target: TARGET,
      threat: THREAT_PRESETS.cruise_missile,
      defendedTarget,
      corridorLengthKm: 120,
      enforceKeepOut: true,
      networkedIaccs: false,
    });

    // Drain any queued batches as tile cache concurrency unlocks subsequent tiles.
    let done = false;
    const both = Promise.all([r1, r2]).then(() => {
      done = true;
    });
    while (!done) {
      while (deferredResolvers.length > 0) {
        deferredResolvers.shift()?.();
      }
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    await both;

    expect(
      posted.some((m) => m.type === 'CANCELLED' && m.channel === 'rose' && m.requestId === 11),
    ).toBe(true);
    expect(posted.some((m) => m.type === 'ROSE_RESULT' && m.requestId === 11)).toBe(false);

    const roseRes = posted.find((m) => m.type === 'ROSE_RESULT' && m.requestId === 12);
    expect(roseRes).toBeDefined();
    if (!roseRes || roseRes.type !== 'ROSE_RESULT') return;
    expect(roseRes.result.bearings).toHaveLength(36);
    expect(roseRes.result.defendedCount).toBe(36);

    // Run OPTIMIZE_GAP_FILLER with 0 radars on land -> should return Top 3 candidates cleanly!
    const fastPosted: WorkerResponse[] = [];
    const fastEngine = new ViewshedWorkerEngine(
      new TerrariumTileCache(async () => makeUniformTile(450)),
      (msg) => {
        fastPosted.push(msg);
      },
    );

    await fastEngine.handleMessage({
      type: 'OPTIMIZE_GAP_FILLER',
      requestId: 21,
      radars: [],
      target: TARGET,
      threat: THREAT_PRESETS.cruise_missile,
      defendedTarget,
      config: {
        presetId: 'barak_8',
        minRadiusKm: 10,
        maxRadiusKm: 30,
        corridorLengthKm: 120,
        enforceKeepOut: true,
        networkedIaccs: false,
      },
      baselineRose: null,
    });

    const optRes = fastPosted.find((m) => m.type === 'OPTIMIZER_RESULT' && m.requestId === 21);
    expect(optRes).toBeDefined();
    if (!optRes || optRes.type !== 'OPTIMIZER_RESULT') return;
    expect(optRes.result.candidates.length).toBeGreaterThanOrEqual(1);
    expect(optRes.result.candidates[0]?.elevationM).toBeGreaterThan(0.5);
  });
});
