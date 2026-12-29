import { describe, expect, it } from 'vitest';
import {
  buildAttackRouteToTarget,
  CAPPED_AUTO_ROUTE_KM,
  createRadarFromPreset,
  DECOY_UNIT_COST_USD_K,
  DEFAULT_HOTSPOT,
  DEFENDED_TARGET_CATALOG,
  DEFENDED_TARGET_MAP,
  findNearestOpposingOrigin,
  isValidGeoPoint,
  MAX_AUTO_ROUTE_KM,
  THREAT_PRESETS,
} from '../../data';
import {
  computeDetectionProbability,
  computeDynamicPk,
  computeRouteLengthMeters,
  computeWilsonCi95,
  createMulberry32,
  destinationPoint,
  haversineDistanceMeters,
  runMonteCarloSimulation,
} from '../../physics';
import {
  createInitialScenarioState,
  DEFAULT_SIM_CONFIG,
  hasNearbyGroundSam,
  quickDeployDefenseForTarget,
} from '../../state/store';
import type { DefendedTarget, GeoPoint, MonteCarloConfig, TargetProfile } from '../../types';
import { decodeScenarioFromHash, encodeScenarioToHash } from '../../utils/urlState';

const ORIGIN: GeoPoint = { lat: 30.3681, lng: 76.8167 }; // Ambala plain

const MEDIUM_AGL_TARGET: TargetProfile = {
  altitudeMeters: 400,
  altitudeReference: 'agl',
  rcsM2: 1.0,
  rcsPresetId: 'reference_1m2',
};

const BASE_CONFIG: MonteCarloConfig = {
  ...DEFAULT_SIM_CONFIG,
  trials: 250,
  seed: 1337,
  raidSize: 1,
  decoyCount: 0,
  arrivalMode: 'simultaneous_salvo',
  staggerIntervalSec: 15,
  doctrine: '1_shot',
  enforceKeepOut: false,
  keepOutMode: 'off',
};

describe('Global & Indian Subcontinent Defended Target Catalog', () => {
  it('contains 58 valid verified sites across all 5 categories and 7 sectors', () => {
    expect(DEFENDED_TARGET_CATALOG).toHaveLength(58);

    const ids = new Set<string>();
    const categories = new Set<string>();
    const sectors = new Set<string>();

    for (const site of DEFENDED_TARGET_CATALOG) {
      expect(ids.has(site.id)).toBe(false);
      ids.add(site.id);
      categories.add(site.category);
      sectors.add(site.sector);
      expect(isValidGeoPoint(site.position)).toBe(true);
      expect(site.keepOutRadiusKm).toBeGreaterThanOrEqual(15);
      expect(site.leakersToNeutralize).toBeGreaterThanOrEqual(1);
    }

    expect(categories.size).toBe(5);
    expect(sectors.size).toBe(7);
    expect(DEFENDED_TARGET_MAP['leh_afs']?.position).toEqual({ lat: 34.1353, lng: 77.5462 });
    expect(DEFENDED_TARGET_MAP['ambala_afs']?.leakersToNeutralize).toBe(4);
    expect(DEFENDED_TARGET_MAP['jamnagar_refinery']?.leakersToNeutralize).toBe(1);
  });

  it('selects opposing-side launch origins and caps routes > 280 km to 250 km', () => {
    const leh = DEFENDED_TARGET_MAP['leh_afs']!;
    const lehOrigin = findNearestOpposingOrigin(leh);
    expect(lehOrigin.side).toBe('regional');

    const sargodha = DEFENDED_TARGET_MAP['paf_mushaf_sargodha']!;
    const sargodhaOrigin = findNearestOpposingOrigin(sargodha);
    expect(sargodhaOrigin.side).toBe('blue');

    // Southern naval base (> 1,000 km from nearest regional base) must cap cleanly to 250 km.
    const karwar = DEFENDED_TARGET_MAP['ins_kadamba_karwar']!;
    const karwarOrigin = findNearestOpposingOrigin(karwar);
    expect(
      haversineDistanceMeters(karwarOrigin.position, karwar.position) / 1000,
    ).toBeGreaterThan(MAX_AUTO_ROUTE_KM);

    const karwarRoute = buildAttackRouteToTarget(karwarOrigin, karwar);
    expect(karwarRoute).toHaveLength(3);
    const routeKm = computeRouteLengthMeters(karwarRoute) / 1000;
    expect(routeKm).toBeCloseTo(CAPPED_AUTO_ROUTE_KM, 0);
    expect(karwarRoute[2]).toEqual(karwar.position);
  });

  it('detects missing nearby SAMs and quick-deploys a 2-layer S-400 + Akash-NG defense', () => {
    const state = createInitialScenarioState(DEFAULT_HOTSPOT); // Ladakh radars
    const karwar = DEFENDED_TARGET_MAP['ins_kadamba_karwar']!;
    expect(hasNearbyGroundSam(state.radars, karwar.position, 350)).toBe(false);

    const deployed = quickDeployDefenseForTarget(state, karwar);
    expect(deployed.radars).toHaveLength(state.radars.length + 2);
    expect(hasNearbyGroundSam(deployed.radars, karwar.position, 350)).toBe(true);
  });
});

describe('Monte Carlo core math primitives', () => {
  it('produces deterministic Mulberry32 sequences and accurate Wilson 95% CI bounds', () => {
    const a = createMulberry32(98765);
    const b = createMulberry32(98765);
    for (let i = 0; i < 10; i++) {
      expect(a()).toBe(b());
    }

    const ci24 = computeWilsonCi95(24, 100);
    expect(ci24.lowerPct).toBeGreaterThan(15);
    expect(ci24.lowerPct).toBeLessThan(24);
    expect(ci24.upperPct).toBeGreaterThan(24);
    expect(ci24.upperPct).toBeLessThan(35);

    const ciZero = computeWilsonCi95(0, 100);
    expect(ciZero.lowerPct).toBe(0);
    expect(ciZero.upperPct).toBeGreaterThan(0);

    const ciFull = computeWilsonCi95(100, 100);
    expect(ciFull.upperPct).toBe(100);
    expect(ciFull.lowerPct).toBeLessThan(100);
  });

  it('tapers Pd near outer range and degrades dynamic Pk for clutter, range, and supersonic speed', () => {
    expect(computeDetectionProbability(0.5)).toBeCloseTo(0.98, 4);
    expect(computeDetectionProbability(1.0)).toBeCloseTo(0.55, 4);
    expect(computeDetectionProbability(0.88)).toBeLessThan(0.98);
    expect(computeDetectionProbability(0.88)).toBeGreaterThan(0.55);

    const nominal = computeDynamicPk(0.8, 0.5, 500, 250);
    const lowClutter = computeDynamicPk(0.8, 0.5, 40, 250);
    const outerRange = computeDynamicPk(0.8, 0.98, 500, 250);
    const supersonic = computeDynamicPk(0.8, 0.5, 500, 680);

    expect(nominal).toBeCloseTo(0.8, 4);
    expect(lowClutter).toBeLessThan(nominal);
    expect(outerRange).toBeLessThan(nominal);
    expect(supersonic).toBeLessThan(nominal);
  });
});

describe('runMonteCarloSimulation', () => {
  const flatRoute = (): readonly GeoPoint[] => {
    const start = destinationPoint(ORIGIN, 270, 50_000);
    const end = ORIGIN;
    return [start, end];
  };

  it('is 100% deterministic for identical seeds and raises kill rate under SSL vs 1-Shot', () => {
    const sam = createRadarFromPreset('akash_ng', ORIGIN, 'sam-1', {
      basePk: 0.65,
      refRangeKm: 90,
      maxInstrumentalRangeKm: 110,
      reactionTimeSec: 8,
      missileSpeedMps: 1000,
      magazineSize: 24,
      maxChannels: 6,
    });
    const route = flatRoute();

    const oneShotA = runMonteCarloSimulation(
      route,
      [sam],
      MEDIUM_AGL_TARGET,
      THREAT_PRESETS.cruise_missile,
      null,
      { ...BASE_CONFIG, doctrine: '1_shot', seed: 4242, trials: 250 },
      () => 200,
    );
    const oneShotB = runMonteCarloSimulation(
      route,
      [sam],
      MEDIUM_AGL_TARGET,
      THREAT_PRESETS.cruise_missile,
      null,
      { ...BASE_CONFIG, doctrine: '1_shot', seed: 4242, trials: 250 },
      () => 200,
    );
    const ssl = runMonteCarloSimulation(
      route,
      [sam],
      MEDIUM_AGL_TARGET,
      THREAT_PRESETS.cruise_missile,
      null,
      { ...BASE_CONFIG, doctrine: 'shoot_shoot_look', seed: 4242, trials: 250 },
      () => 200,
    );

    expect(oneShotA).not.toBeNull();
    expect(oneShotB).not.toBeNull();
    expect(ssl).not.toBeNull();
    if (!oneShotA || !oneShotB || !ssl) return;

    // Seed determinism
    expect(oneShotA.trialsWithLeaker).toBe(oneShotB.trialsWithLeaker);
    expect(oneShotA.totalKills).toBe(oneShotB.totalKills);
    expect(oneShotA.meanInterceptorsFired).toBe(oneShotB.meanInterceptorsFired);

    // SSL achieves strictly more kills and fires ~2x interceptors compared to 1-Shot
    expect(ssl.totalKills).toBeGreaterThan(oneShotA.totalKills);
    expect(ssl.penetrationRatePct).toBeLessThan(oneShotA.penetrationRatePct);
    expect(ssl.meanInterceptorsFired).toBeGreaterThan(oneShotA.meanInterceptorsFired * 1.6);
  });

  it('falls back cleanly to firing the last 1 round under SSL when only 1 round remains', () => {
    const sam = createRadarFromPreset('pantsir_shorad', ORIGIN, 'sam-last-round', {
      basePk: 0.9,
      refRangeKm: 60,
      maxInstrumentalRangeKm: 80,
      reactionTimeSec: 5,
      missileSpeedMps: 1000,
      magazineSize: 1, // Only 1 round in magazine!
      maxChannels: 4,
    });
    const route = flatRoute();

    const result = runMonteCarloSimulation(
      route,
      [sam],
      MEDIUM_AGL_TARGET,
      THREAT_PRESETS.cruise_missile,
      null,
      { ...BASE_CONFIG, doctrine: 'shoot_shoot_look', trials: 100, raidSize: 1 },
      () => 200,
    );

    expect(result).not.toBeNull();
    if (!result) return;
    expect(result.meanInterceptorsFired).toBeGreaterThan(0.8);
    expect(result.meanInterceptorsFired).toBeLessThanOrEqual(1.0);
    expect(result.totalKills).toBeGreaterThan(50);
  });

  it('models channel saturation under a 20-missile simultaneous salvo and magazine exhaustion when staggered', () => {
    const route = flatRoute();

    // Simultaneous 20-missile salvo vs 4 channels (plenty of ammo = 32) -> channel_saturation dominates
    const channelBoundSam = createRadarFromPreset('s400', ORIGIN, 'sam-ch', {
      basePk: 0.85,
      refRangeKm: 120,
      maxInstrumentalRangeKm: 150,
      reactionTimeSec: 8,
      missileSpeedMps: 1200,
      magazineSize: 32,
      maxChannels: 4,
    });

    const salvoRes = runMonteCarloSimulation(
      route,
      [channelBoundSam],
      MEDIUM_AGL_TARGET,
      THREAT_PRESETS.cruise_missile,
      DEFENDED_TARGET_MAP['ambala_afs']!,
      {
        ...BASE_CONFIG,
        trials: 100,
        raidSize: 20,
        arrivalMode: 'simultaneous_salvo',
        doctrine: '1_shot',
        enforceKeepOut: false,
      },
      () => 200,
    );

    expect(salvoRes).not.toBeNull();
    if (!salvoRes) return;
    expect(salvoRes.failureBreakdown.channel_saturation).toBeGreaterThan(50);
    expect(salvoRes.missionKillRatePct).toBeGreaterThan(80);

    // Staggered 16-missile wave (60s apart so channels reset) vs magazineSize=6 -> magazine_exhausted dominates
    const magBoundSam = createRadarFromPreset('pantsir_shorad', ORIGIN, 'sam-mag', {
      basePk: 0.9,
      refRangeKm: 80,
      maxInstrumentalRangeKm: 100,
      reactionTimeSec: 5,
      missileSpeedMps: 1200,
      magazineSize: 6,
      maxChannels: 4,
    });

    const staggeredRes = runMonteCarloSimulation(
      route,
      [magBoundSam],
      MEDIUM_AGL_TARGET,
      THREAT_PRESETS.cruise_missile,
      null,
      {
        ...BASE_CONFIG,
        trials: 100,
        raidSize: 16,
        arrivalMode: 'staggered',
        staggerIntervalSec: 45,
        doctrine: '1_shot',
        enforceKeepOut: false,
      },
      () => 200,
    );

    expect(staggeredRes).not.toBeNull();
    if (!staggeredRes) return;
    expect(staggeredRes.failureBreakdown.magazine_exhausted).toBeGreaterThan(60);
    expect(staggeredRes.meanInterceptorsFired).toBeLessThanOrEqual(6);
  });

  it('shuffles decoys with real weapons so decoys absorb channels and raise real leakers', () => {
    const sam = createRadarFromPreset('akash_ng', ORIGIN, 'sam-decoy', {
      basePk: 0.9,
      refRangeKm: 100,
      maxInstrumentalRangeKm: 120,
      reactionTimeSec: 6,
      missileSpeedMps: 1100,
      magazineSize: 24,
      maxChannels: 4,
    });
    const route = flatRoute();

    const noDecoys = runMonteCarloSimulation(
      route,
      [sam],
      MEDIUM_AGL_TARGET,
      THREAT_PRESETS.cruise_missile,
      null,
      {
        ...BASE_CONFIG,
        trials: 250,
        raidSize: 4,
        decoyCount: 0,
        arrivalMode: 'simultaneous_salvo',
        doctrine: '1_shot',
      },
      () => 200,
    );
    const withDecoys = runMonteCarloSimulation(
      route,
      [sam],
      MEDIUM_AGL_TARGET,
      THREAT_PRESETS.cruise_missile,
      null,
      {
        ...BASE_CONFIG,
        trials: 250,
        raidSize: 4,
        decoyCount: 8,
        arrivalMode: 'simultaneous_salvo',
        doctrine: '1_shot',
      },
      () => 200,
    );

    expect(noDecoys).not.toBeNull();
    expect(withDecoys).not.toBeNull();
    if (!noDecoys || !withDecoys) return;

    expect(withDecoys.meanLeakersPerTrial).toBeGreaterThan(noDecoys.meanLeakersPerTrial);
    expect(withDecoys.failureBreakdown.channel_saturation).toBeGreaterThan(0);
  });

  it('counts intercepts occurring inside the Keep-Out Radius as failed defense when enforced in strict_standoff mode', () => {
    // Route starts 22 km west of ORIGIN; keep-out radius = 25 km -> entire corridor is inside strict standoff keep-out!
    const defended: DefendedTarget = {
      ...DEFENDED_TARGET_MAP['ambala_afs']!,
      position: ORIGIN,
      keepOutRadiusKm: 25,
    };
    const sam = createRadarFromPreset('akash_ng', ORIGIN, 'sam-ko', {
      basePk: 0.9,
      refRangeKm: 80,
      maxInstrumentalRangeKm: 100,
      reactionTimeSec: 6,
      missileSpeedMps: 1000,
    });
    const shortRoute: readonly GeoPoint[] = [destinationPoint(ORIGIN, 270, 22_000), ORIGIN];

    const enforced = runMonteCarloSimulation(
      shortRoute,
      [sam],
      MEDIUM_AGL_TARGET,
      THREAT_PRESETS.cruise_missile,
      defended,
      { ...BASE_CONFIG, trials: 100, enforceKeepOut: true, keepOutMode: 'strict_standoff' },
      () => 200,
    );
    const ignored = runMonteCarloSimulation(
      shortRoute,
      [sam],
      MEDIUM_AGL_TARGET,
      THREAT_PRESETS.cruise_missile,
      defended,
      { ...BASE_CONFIG, trials: 100, enforceKeepOut: false, keepOutMode: 'off' },
      () => 200,
    );

    expect(enforced).not.toBeNull();
    expect(ignored).not.toBeNull();
    if (!enforced || !ignored) return;

    expect(enforced.penetrationRatePct).toBe(100);
    expect(enforced.failureBreakdown.inside_keepout).toBeGreaterThanOrEqual(90);
    expect(ignored.penetrationRatePct).toBeLessThan(40);
  });

  it('distinguishes expendable weapons from manned aircraft in cost-exchange accounting', () => {
    const route = flatRoute();
    // No radars -> 0 kills -> expendable cruise missiles still spend full offense cost; manned jets spend $0!
    const expendable = runMonteCarloSimulation(
      route,
      [],
      MEDIUM_AGL_TARGET,
      THREAT_PRESETS.cruise_missile,
      null,
      { ...BASE_CONFIG, trials: 100, raidSize: 4, decoyCount: 2 },
      () => 200,
    );
    const manned = runMonteCarloSimulation(
      route,
      [],
      MEDIUM_AGL_TARGET,
      THREAT_PRESETS.fighter_4_5,
      null,
      { ...BASE_CONFIG, trials: 100, raidSize: 4, decoyCount: 0 },
      () => 200,
    );

    expect(expendable?.meanOffenseCostUsdK).toBe(
      4 * THREAT_PRESETS.cruise_missile.unitCostUsdK + 2 * DECOY_UNIT_COST_USD_K,
    );
    expect(manned?.meanOffenseCostUsdK).toBe(0);
    expect(manned?.costExchangeRatio).toBeNull();
  });

  it('preserves V1 #s=... share link compatibility with full SAM engagement parameters populated', () => {
    const base = createInitialScenarioState(DEFAULT_HOTSPOT);
    const hash = encodeScenarioToHash({
      hotspotId: base.hotspot.id,
      camera: {
        center: { lat: 34.02, lng: 78.35 },
        zoom: 7.4,
        pitch: 0,
        bearing: 0,
        is3D: false,
      },
      showBrochure: true,
      target: base.target,
      radars: base.radars,
      threatId: base.threatId,
      waypoints: base.waypoints,
    });
    const decoded = decodeScenarioFromHash(hash);
    expect(decoded.kind).toBe('ok');
    if (decoded.kind !== 'ok') return;

    const firstSam = decoded.scenario.radars[0];
    expect(firstSam?.basePk).toBeGreaterThan(0.5);
    expect(firstSam?.magazineSize).toBeGreaterThan(0);
    expect(firstSam?.maxChannels).toBeGreaterThan(0);
    expect(firstSam?.interceptorCostUsdK).toBeGreaterThan(0);
  });
});
