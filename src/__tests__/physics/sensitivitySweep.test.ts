import { describe, expect, it } from 'vitest';
import { createRadarFromPreset, THREAT_PRESETS } from '../../data';
import {
  computeAbComparisonDelta,
  DEFAULT_SWEEP_ALTITUDES_M,
  DEFAULT_SWEEP_RCS_M2,
  DEFAULT_SWEEP_SALVO_SIZES,
  destinationPoint,
  haversineDistanceMeters,
  runMonteCarloSimulation,
  runSensitivitySweep,
  TERRARIUM_TILE_SIZE,
  type ElevationSampler,
} from '../../physics';
import type {
  AbComparisonBaseline,
  GeoPoint,
  MonteCarloConfig,
  TargetProfile,
  WorkerResponse,
} from '../../types';
import { TerrariumTileCache, type TileLoader } from '../../workers/tileCache';
import { ViewshedWorkerEngine } from '../../workers/viewshedEngine';

const FLAT_TERRAIN: ElevationSampler = () => 0;

function makeSimConfig(overrides: Partial<MonteCarloConfig> = {}): MonteCarloConfig {
  return {
    trials: 100,
    seed: 4242,
    raidSize: 4,
    decoyCount: 0,
    arrivalMode: 'simultaneous_salvo',
    staggerIntervalSec: 12,
    doctrine: 'shoot_shoot_look',
    enforceKeepOut: true,
    keepOutMode: 'threat_aware',
    networkedIaccs: true,
    seadArmCount: 0,
    ...overrides,
  };
}

function makeTarget(altitudeMeters = 2000, rcsM2 = 1.0): TargetProfile {
  return {
    altitudeMeters,
    altitudeReference: 'msl',
    rcsM2,
    rcsPresetId: 'custom',
  };
}

describe('Sensitivity Sweep Engine & Common Random Numbers (CRN)', () => {
  it('runs a deterministic 8-point Salvo sweep showing channel/magazine saturation rise and knee', () => {
    const basePos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const startPos = destinationPoint(basePos, 0, 90_000);
    const waypoints: readonly GeoPoint[] = [startPos, basePos];
    // Single QRSAM (2 channels, 8 ready rounds) -> saturates cleanly at larger salvos
    const qrsam = createRadarFromPreset('qrsam', basePos, 'qrsam-sweep');
    const threat = THREAT_PRESETS.cruise_missile;

    const r1 = runSensitivitySweep(
      waypoints,
      [qrsam],
      makeTarget(1500, threat.defaultRcsM2),
      threat,
      null,
      makeSimConfig({ seed: 777 }),
      { axis: 'salvo', trialsPerPoint: 40 },
      FLAT_TERRAIN,
    );
    const r2 = runSensitivitySweep(
      waypoints,
      [qrsam],
      makeTarget(1500, threat.defaultRcsM2),
      threat,
      null,
      makeSimConfig({ seed: 777 }),
      { axis: 'salvo', trialsPerPoint: 40 },
      FLAT_TERRAIN,
    );

    expect(r1).not.toBeNull();
    expect(r2).not.toBeNull();
    if (!r1 || !r2) return;

    expect(r1.axis).toBe('salvo');
    expect(r1.points).toHaveLength(DEFAULT_SWEEP_SALVO_SIZES.length);
    expect(r1.seed).toBe(777);
    // Deterministic CRN: exact match on re-run
    expect(r1.points.map((p) => p.penetrationRatePct)).toEqual(
      r2.points.map((p) => p.penetrationRatePct),
    );
    // 24-weapon salvo penetrates far more than a single missile
    expect(r1.points[r1.points.length - 1]!.penetrationRatePct).toBeGreaterThan(
      r1.points[0]!.penetrationRatePct,
    );
    expect(r1.thresholdKneeIndex).not.toBeNull();
    expect(r1.thresholdKneeLabel).not.toBeNull();
  });

  it('forces AGL on the 9-point Altitude sweep so high-plateau Ladakh targets never spawn underground', () => {
    const basePos: GeoPoint = { lat: 34.13, lng: 77.55 };
    const startPos = destinationPoint(basePos, 90, 60_000);
    const waypoints: readonly GeoPoint[] = [startPos, basePos];
    // 3,500 m plateau with a 4,200 m ridge halfway (700 m above plateau)
    const plateauWithRidge: ElevationSampler = (pt) => {
      const distKm = haversineDistanceMeters(basePos, pt) / 1000;
      if (distKm >= 25 && distKm <= 30) return 4200;
      return 3500;
    };
    const sam = createRadarFromPreset('barak_8', basePos, 'b8-ladakh');
    const threat = THREAT_PRESETS.fighter_4_5;

    // Input target uses MSL (e.g., 5000 m MSL), yet altitude sweep MUST force AGL
    const res = runSensitivitySweep(
      waypoints,
      [sam],
      { altitudeMeters: 5000, altitudeReference: 'msl', rcsM2: 3.0, rcsPresetId: 'custom' },
      threat,
      null,
      makeSimConfig({ raidSize: 2, seed: 101 }),
      { axis: 'altitude', trialsPerPoint: 30 },
      plateauWithRidge,
    );

    expect(res).not.toBeNull();
    if (!res) return;
    expect(res.axisLabel).toBe('Altitude (AGL)');
    expect(res.points).toHaveLength(DEFAULT_SWEEP_ALTITUDES_M.length);
    // At 5,000 m AGL (~8,500 m MSL, well above the 4,200 m ridge) SAM intercepts far more than at 50 m AGL
    const lowPen = res.points[0]!.penetrationRatePct; // 50 m AGL
    const highPen = res.points[6]!.penetrationRatePct; // 5000 m AGL
    expect(highPen).toBeLessThanOrEqual(lowPen);
  });

  it('runs an 8-point log-spaced RCS sweep and records per-trial rows only on standard Monte Carlo runs', () => {
    const basePos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const startPos = destinationPoint(basePos, 0, 95_000);
    const waypoints: readonly GeoPoint[] = [startPos, basePos];
    const sam = createRadarFromPreset('barak_8', basePos, 'b8-rcs');
    const threat = THREAT_PRESETS.stealth_jet;

    const sweep = runSensitivitySweep(
      waypoints,
      [sam],
      makeTarget(4000, 0.01),
      threat,
      null,
      makeSimConfig({ raidSize: 2, seed: 99 }),
      { axis: 'rcs', trialsPerPoint: 30 },
      FLAT_TERRAIN,
    );
    expect(sweep).not.toBeNull();
    expect(sweep!.points).toHaveLength(DEFAULT_SWEEP_RCS_M2.length);

    // Standard Monte Carlo populates trialRecords; includeTrialRecords: false omits them
    const mcWith = runMonteCarloSimulation(
      waypoints,
      [sam],
      makeTarget(4000, 1.0),
      threat,
      null,
      makeSimConfig({ trials: 100 }),
      FLAT_TERRAIN,
    );
    expect(mcWith?.trialRecords).toHaveLength(100);
    expect(mcWith?.trialRecords?.[0]?.trial).toBe(1);
    expect(mcWith?.trialRecords?.[99]?.trial).toBe(100);

    const mcWithout = runMonteCarloSimulation(
      waypoints,
      [sam],
      makeTarget(4000, 1.0),
      threat,
      null,
      makeSimConfig({ trials: 100 }),
      FLAT_TERRAIN,
      { includeTrialRecords: false },
    );
    expect(mcWithout?.trialRecords).toBeUndefined();
  });
});

describe('Same-Seed A/B Delta Computation & Worker Sweep Channel', () => {
  it('computes signed B - A deltas with negative = defense improvement across all 5 metrics including Def:Off CER', () => {
    const basePos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const startPos = destinationPoint(basePos, 0, 90_000);
    const waypoints: readonly GeoPoint[] = [startPos, basePos];
    const sam = createRadarFromPreset('barak_8', basePos, 'b8-ab');
    const threat = THREAT_PRESETS.cruise_missile;

    const resA = runMonteCarloSimulation(
      waypoints,
      [sam],
      makeTarget(2000, threat.defaultRcsM2),
      threat,
      null,
      makeSimConfig({ trials: 100, seed: 555, raidSize: 6 }),
      FLAT_TERRAIN,
    )!;

    // Improved Layout B: lower penetration, lower mission kill, lower Def:Off ratio (0.8 vs 1.5)
    const mockResA = {
      ...resA,
      penetrationRatePct: 60.0,
      missionKillRatePct: 45.0,
      meanInterceptorsFired: 10.0,
      radarsSuppressedMean: 1.0,
      costExchangeRatio: 1.5,
    };
    const mockResB = {
      ...resA,
      penetrationRatePct: 20.0,
      missionKillRatePct: 10.0,
      meanInterceptorsFired: 8.5,
      radarsSuppressedMean: 0.25,
      costExchangeRatio: 0.8,
    };

    const baseline: AbComparisonBaseline = {
      pinnedAtIso: '2026-12-28T00:00:00.000Z',
      seed: 555,
      configTag: '1 site · IACCS ON · Always-On',
      result: mockResA,
      activeRadarCount: 1,
      networkedIaccs: true,
      atmosphere: 'standard',
      sojEnabled: false,
      spjEnabled: false,
      seadArmCount: 0,
    };

    const delta = computeAbComparisonDelta(baseline, mockResB);
    expect(delta.sameSeed).toBe(true);
    expect(delta.penetrationDeltaPct).toBe(-40);
    expect(delta.missionKillDeltaPct).toBe(-35);
    expect(delta.interceptorsDelta).toBe(-1.5);
    expect(delta.suppressedRadarsDelta).toBe(-0.75);
    expect(delta.costExchangeDelta).toBe(-0.7); // negative = cheaper defense per offense dollar

    // Null-safe Cost-Exchange when offense or defense cost yields null
    const nullCerDelta = computeAbComparisonDelta(baseline, {
      ...mockResB,
      costExchangeRatio: null,
      seed: 999,
    });
    expect(nullCerDelta.costExchangeDelta).toBeNull();
    expect(nullCerDelta.sameSeed).toBe(false);
  });

  it('executes RUN_SENSITIVITY_SWEEP and supports independent sweep channel cancellation in ViewshedWorkerEngine', async () => {
    const loader: TileLoader = async () =>
      new Float32Array(TERRARIUM_TILE_SIZE * TERRARIUM_TILE_SIZE);
    const posted: WorkerResponse[] = [];
    const cache = new TerrariumTileCache(loader, { maxConcurrency: 8 });
    const engine = new ViewshedWorkerEngine(cache, (msg) => {
      posted.push(msg);
    });

    const basePos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const startPos = destinationPoint(basePos, 0, 80_000);
    const sam = createRadarFromPreset('qrsam', basePos, 'qrsam-worker');
    const threat = THREAT_PRESETS.cruise_missile;

    await engine.handleMessage({
      type: 'RUN_SENSITIVITY_SWEEP',
      requestId: 10,
      radars: [sam],
      target: makeTarget(1000, threat.defaultRcsM2),
      threat,
      waypoints: [startPos, basePos],
      defendedTarget: null,
      baseSimConfig: makeSimConfig({ seed: 42 }),
      sweepConfig: { axis: 'salvo', trialsPerPoint: 30 },
    });

    const sweepMsg = posted.find(
      (m) => m.type === 'SENSITIVITY_SWEEP_RESULT' && m.requestId === 10,
    );
    expect(sweepMsg?.type).toBe('SENSITIVITY_SWEEP_RESULT');
    if (sweepMsg?.type === 'SENSITIVITY_SWEEP_RESULT') {
      expect(sweepMsg.result.points).toHaveLength(8);
    }

    // Explicit pre-cancel drops requestId 11 cleanly
    await engine.handleMessage({ type: 'CANCEL', requestId: 11, channel: 'sweep' });
    await engine.handleMessage({
      type: 'RUN_SENSITIVITY_SWEEP',
      requestId: 11,
      radars: [sam],
      target: makeTarget(1000, threat.defaultRcsM2),
      threat,
      waypoints: [startPos, basePos],
      defendedTarget: null,
      baseSimConfig: makeSimConfig({ seed: 42 }),
      sweepConfig: { axis: 'salvo', trialsPerPoint: 30 },
    });
    const cancelled = posted.find(
      (m) => m.type === 'CANCELLED' && m.channel === 'sweep' && m.requestId === 11,
    );
    expect(cancelled).toBeDefined();
  });
});
