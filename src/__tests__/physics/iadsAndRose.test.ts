import { describe, expect, it } from 'vitest';
import {
  createRadarFromPreset,
  DEFAULT_HOTSPOT,
  DEFENDED_TARGET_MAP,
  RADAR_PRESETS,
  THREAT_PRESETS,
} from '../../data';
import {
  analyzeAttackPath,
  computeVulnerabilityRose,
  destinationPoint,
  haversineDistanceMeters,
  IACCS_HANDOFF_LATENCY_SEC,
  IACCS_PK_MODIFIER,
  initialBearingDeg,
  MIN_LAND_ELEVATION_M,
  optimizeGapFillerSites,
  runMonteCarloSimulation,
} from '../../physics';
import {
  addRadarToState,
  createInitialScenarioState,
  createScenarioStateFromDecoded,
  deployOptimizedCandidateInState,
  invalidateRoseAndOptimizer,
  quickDeployDefenseForTarget,
  toggleNetworkedIaccsInState,
} from '../../state/store';
import type {
  DefendedTarget,
  GeoPoint,
  MonteCarloConfig,
  RadarPresetId,
  TargetProfile,
  VulnerabilityRoseResult,
} from '../../types';
import { decodeScenarioFromHash, encodeScenarioToHash } from '../../utils/urlState';

const ORIGIN: GeoPoint = { lat: 30.0, lng: 76.0 };

const TEST_ASSET: DefendedTarget = {
  id: 'test-airbase',
  name: 'Test Airbase',
  category: 'airbase',
  side: 'blue',
  sector: 'northern_western',
  defenderFaction: 'india',
  region: 'india_defense',
  position: ORIGIN,
  keepOutRadiusKm: 15,
  hardening: 'hardened',
  leakersToNeutralize: 3,
  notes: 'Synthetic test target',
};

const CRUISE_TARGET: TargetProfile = {
  altitudeMeters: 150,
  altitudeReference: 'agl',
  rcsM2: 0.2,
  rcsPresetId: 'cruise_missile',
};

const REF_1M2_TARGET: TargetProfile = {
  altitudeMeters: 500,
  altitudeReference: 'agl',
  rcsM2: 1.0,
  rcsPresetId: 'reference_1m2',
};

function makeSimConfig(overrides?: Partial<MonteCarloConfig>): MonteCarloConfig {
  return {
    trials: 100,
    seed: 202608,
    raidSize: 1,
    decoyCount: 0,
    arrivalMode: 'simultaneous_salvo',
    staggerIntervalSec: 12,
    doctrine: '1_shot',
    enforceKeepOut: true,
    networkedIaccs: false,
    ...overrides,
  };
}

describe('Milestone 8 — Layered Regional IADS Arsenal', () => {
  const regionalIds: readonly RadarPresetId[] = [
    'kusha_m1',
    'kusha_m2',
    'kusha_m3',
    'barak_8',
    'qrsam',
  ];

  it('defines realistic unclassified engagement & search specs for all 5 regional presets', () => {
    for (const id of regionalIds) {
      const p = RADAR_PRESETS[id];
      expect(p).toBeDefined();
      expect(['long_sam', 'medium_sam', 'shorad']).toContain(p.category);
      expect(p.engagementRangeKm).toBeGreaterThan(0);
      expect(p.refRangeKm).toBeGreaterThanOrEqual(p.engagementRangeKm);
      expect(p.basePk).toBeGreaterThanOrEqual(0.75);
      expect(p.basePk).toBeLessThanOrEqual(0.95);
      expect(p.magazineSize).toBeGreaterThanOrEqual(16);
      expect(p.maxChannels).toBeGreaterThanOrEqual(4);
      expect(p.interceptorCostUsdK).toBeGreaterThan(0);
    }

    expect(RADAR_PRESETS.kusha_m1.engagementRangeKm).toBe(150);
    expect(RADAR_PRESETS.kusha_m1.refRangeKm).toBe(220);
    expect(RADAR_PRESETS.kusha_m2.engagementRangeKm).toBe(250);
    expect(RADAR_PRESETS.kusha_m2.refRangeKm).toBe(320);
    expect(RADAR_PRESETS.kusha_m3.engagementRangeKm).toBe(380);
    expect(RADAR_PRESETS.kusha_m3.refRangeKm).toBe(450);
    expect(RADAR_PRESETS.barak_8.engagementRangeKm).toBe(85);
    expect(RADAR_PRESETS.barak_8.refRangeKm).toBe(120);
    expect(RADAR_PRESETS.qrsam.engagementRangeKm).toBe(30);
    expect(RADAR_PRESETS.qrsam.refRangeKm).toBe(100);
    expect(RADAR_PRESETS.qrsam.minRangeKm).toBe(5);
  });

  it('enforces QRSAM search (100 km) vs kinematic engagement (5-30 km) boundary', () => {
    const qrsam = createRadarFromPreset('qrsam', ORIGIN, 'qrsam-1');
    // Inbound route from 80 km east directly over the battery to 1 km east.
    const start = destinationPoint(ORIGIN, 90, 80_000);
    const end = destinationPoint(ORIGIN, 90, 1_000);

    const analysis = analyzeAttackPath(
      [start, end],
      [qrsam],
      REF_1M2_TARGET,
      THREAT_PRESETS.fighter_4_5,
      () => 100,
      { sampleCount: 160, networkedIaccs: false },
    );

    expect(analysis).not.toBeNull();
    if (!analysis) return;

    // Between ~55 km and 35 km from QRSAM: inside 100 km search, outside 30 km engagement -> detected only!
    const midSamples = analysis.samples.filter((s) => {
      const distKm = haversineDistanceMeters(s.position, ORIGIN) / 1000;
      return distKm >= 36 && distKm <= 58;
    });
    expect(midSamples.length).toBeGreaterThan(10);
    expect(midSamples.every((s) => s.state === 'detected')).toBe(true);
    expect(midSamples.every((s) => s.lockingRadarIds.length === 0)).toBe(true);

    // Inside 5-30 km envelope -> locked!
    const engageSamples = analysis.samples.filter((s) => {
      const distKm = haversineDistanceMeters(s.position, ORIGIN) / 1000;
      return distKm >= 8 && distKm <= 26;
    });
    expect(engageSamples.length).toBeGreaterThan(10);
    expect(engageSamples.every((s) => s.state === 'locked')).toBe(true);

    // Inside 5 km minimum range dead-zone -> detected only, NOT locked!
    const deadZoneSamples = analysis.samples.filter((s) => {
      const distKm = haversineDistanceMeters(s.position, ORIGIN) / 1000;
      return distKm <= 4.0;
    });
    expect(deadZoneSamples.length).toBeGreaterThan(0);
    expect(deadZoneSamples.every((s) => s.state === 'detected')).toBe(true);
    expect(deadZoneSamples.every((s) => s.lockingRadarIds.length === 0)).toBe(true);
  });
});

describe('Milestone 8 — IACCS Engage-on-Remote Datalink', () => {
  it('allows an AWACS to cue a mountain-masked valley SAM in Networked IACCS mode', () => {
    const samPos = ORIGIN;
    const sam = createRadarFromPreset('kusha_m2', samPos, 'sam-valley', {
      label: 'Kusha-M2 Valley',
    });
    // High-altitude AWACS orbiting 50 km south with clear look-down over the wall.
    const awacs = createRadarFromPreset(
      'awacs',
      destinationPoint(ORIGIN, 180, 50_000),
      'awacs-1',
      { label: 'Netra AEW&C' },
    );

    // 2,400 m ridge wall between 8 km and 14 km east of the valley SAM blocking organic LOS.
    const ridgeDem = (pt: GeoPoint): number => {
      const dM = haversineDistanceMeters(samPos, pt);
      const b = initialBearingDeg(samPos, pt);
      if (dM >= 8_000 && dM <= 14_000 && b >= 65 && b <= 115) {
        return 2400;
      }
      return 100;
    };

    // Route approaching from 110 km east to 25 km east (always behind the eastern ridge from the valley SAM).
    const start = destinationPoint(samPos, 90, 110_000);
    const end = destinationPoint(samPos, 90, 25_000);

    // Autonomous mode (IACCS OFF): AWACS detects, valley SAM is terrain-masked -> NO LOCKS -> EVADED!
    const autoAnalysis = analyzeAttackPath(
      [start, end],
      [sam, awacs],
      REF_1M2_TARGET,
      THREAT_PRESETS.cruise_missile,
      ridgeDem,
      { sampleCount: 120, networkedIaccs: false },
    );
    expect(autoAnalysis).not.toBeNull();
    expect(autoAnalysis?.verdict.level).toBe('evaded');
    expect(autoAnalysis?.verdict.engagedViaDatalink).toBe(false);
    expect(autoAnalysis?.samples.some((s) => s.state === 'locked')).toBe(false);

    // Networked IACCS mode (IACCS ON): AWACS cues valley Kusha-M2 -> LOCKED & INTERCEPTED!
    const iaccsAnalysis = analyzeAttackPath(
      [start, end],
      [sam, awacs],
      REF_1M2_TARGET,
      THREAT_PRESETS.cruise_missile,
      ridgeDem,
      { sampleCount: 120, networkedIaccs: true },
    );
    expect(iaccsAnalysis).not.toBeNull();
    expect(iaccsAnalysis?.verdict.level).toBe('intercepted');
    expect(iaccsAnalysis?.verdict.engagedViaDatalink).toBe(true);
    expect(iaccsAnalysis?.verdict.cueingSensorLabel).toBe('Netra AEW&C');
    expect(iaccsAnalysis?.verdict.interceptingRadarLabel).toBe('Kusha-M2 Valley');

    // Monte Carlo A/B test: Autonomous 100% leaker vs Networked IACCS high intercept with remoteCuedKills > 0!
    const autoMc = runMonteCarloSimulation(
      [start, end],
      [sam, awacs],
      REF_1M2_TARGET,
      THREAT_PRESETS.cruise_missile,
      TEST_ASSET,
      makeSimConfig({ networkedIaccs: false, enforceKeepOut: false }),
      ridgeDem,
    );
    const iaccsMc = runMonteCarloSimulation(
      [start, end],
      [sam, awacs],
      REF_1M2_TARGET,
      THREAT_PRESETS.cruise_missile,
      TEST_ASSET,
      makeSimConfig({ networkedIaccs: true, enforceKeepOut: false }),
      ridgeDem,
    );

    expect(autoMc).not.toBeNull();
    expect(iaccsMc).not.toBeNull();
    if (!autoMc || !iaccsMc) return;

    expect(autoMc.networkedIaccs).toBe(false);
    expect(autoMc.trialsWithLeaker).toBe(100);
    expect(autoMc.remoteCuedKills).toBe(0);

    expect(iaccsMc.networkedIaccs).toBe(true);
    expect(iaccsMc.trialsWithLeaker).toBeLessThan(35);
    expect(iaccsMc.remoteCuedKills).toBeGreaterThan(60);
    expect(IACCS_HANDOFF_LATENCY_SEC).toBe(2.0);
    expect(IACCS_PK_MODIFIER).toBeCloseTo(0.94, 4);
  });
});

describe('Milestone 8 — 360° Threat-Axis Vulnerability Rose', () => {
  it('scores 36/36 (100%) on flat terrain with a central long-range battery', () => {
    const kusha = createRadarFromPreset('kusha_m2', ORIGIN, 'kusha-flat');
    const rose = computeVulnerabilityRose(
      TEST_ASSET,
      [kusha],
      REF_1M2_TARGET,
      THREAT_PRESETS.cruise_missile,
      () => 100,
      { corridorLengthKm: 120, enforceKeepOut: true, networkedIaccs: false },
    );

    expect(rose).not.toBeNull();
    if (!rose) return;
    expect(rose.bearings).toHaveLength(36);
    expect(rose.defendedCount).toBe(36);
    expect(rose.blindCount).toBe(0);
    expect(rose.perimeterSecurityPct).toBeCloseTo(100, 1);
  });

  it('identifies blind eastern bearings behind a synthetic 2,500 m mountain arc while keeping western bearings defended', () => {
    const sam = createRadarFromPreset('barak_8', ORIGIN, 'barak-valley');

    // Tall eastern mountain range at 12-24 km from target blocking 60°..120° bearings.
    const mountainArcDem = (pt: GeoPoint): number => {
      const distM = haversineDistanceMeters(ORIGIN, pt);
      const b = initialBearingDeg(ORIGIN, pt);
      if (distM >= 12_000 && distM <= 24_000 && b >= 55 && b <= 125) {
        return 2500;
      }
      return 100;
    };

    const rose = computeVulnerabilityRose(
      TEST_ASSET,
      [sam],
      CRUISE_TARGET,
      THREAT_PRESETS.cruise_missile,
      mountainArcDem,
      {
        corridorLengthKm: 120,
        enforceKeepOut: true,
        keepOutMode: 'strict_standoff',
        networkedIaccs: false,
      },
    );

    expect(rose).not.toBeNull();
    if (!rose) return;

    const east90 = rose.bearings.find((b) => b.bearingDeg === 90);
    const west270 = rose.bearings.find((b) => b.bearingDeg === 270);
    expect(east90?.status).toBe('blind');
    expect(west270?.status).toBe('defended');
    expect(rose.blindCount).toBeGreaterThanOrEqual(5);
    expect(rose.defendedCount).toBeGreaterThanOrEqual(20);
    expect(rose.perimeterSecurityPct).toBeGreaterThan(50);
    expect(rose.perimeterSecurityPct).toBeLessThan(90);
  });
});

describe('Milestone 8 — Terrain-Aware Gap-Filler Site Optimizer', () => {
  it('enforces strict land-only guardrail (> 0.5 m DEM) and never places radars on water/ocean cells', () => {
    expect(MIN_LAND_ELEVATION_M).toBe(0.5);
    const allWaterDem = (): number => 0.0;

    const result = optimizeGapFillerSites(
      TEST_ASSET,
      [],
      REF_1M2_TARGET,
      THREAT_PRESETS.cruise_missile,
      {
        presetId: 'qrsam',
        minRadiusKm: 10,
        maxRadiusKm: 35,
        corridorLengthKm: 120,
        enforceKeepOut: true,
        networkedIaccs: false,
      },
      allWaterDem,
    );

    expect(result).not.toBeNull();
    expect(result?.candidates).toHaveLength(0);
    expect(result?.message).toMatch(/land elevation/i);
  });

  it('short-circuits cleanly when baseline perimeter is already 36/36 (100%) defended', () => {
    const kusha = createRadarFromPreset('kusha_m2', ORIGIN, 'kusha-full');
    const result = optimizeGapFillerSites(
      TEST_ASSET,
      [kusha],
      REF_1M2_TARGET,
      THREAT_PRESETS.cruise_missile,
      {
        presetId: 'qrsam',
        minRadiusKm: 10,
        maxRadiusKm: 35,
        corridorLengthKm: 120,
        enforceKeepOut: true,
        networkedIaccs: false,
      },
      () => 500,
    );

    expect(result).not.toBeNull();
    expect(result?.baselineDefendedCount).toBe(36);
    expect(result?.totalBlindBearings).toBe(0);
    expect(result?.candidates).toHaveLength(0);
    expect(result?.message).toMatch(/100%|No blind corridors/i);
  });

  it('finds an elevated eastern ridge to close blind corridors and gets IACCS network synergy when enabled', () => {
    // Valley long-range SAM sits at ORIGIN (100 m elev), blocked on the East by a 2,200 m ridge at 14-26 km.
    const valleySam = createRadarFromPreset('kusha_m2', ORIGIN, 'kusha-valley');

    const ridgeDem = (pt: GeoPoint): number => {
      const dM = haversineDistanceMeters(ORIGIN, pt);
      const b = initialBearingDeg(ORIGIN, pt);
      // Prominent eastern ridge peak around 90° bearing, 20 km east
      if (dM >= 14_000 && dM <= 26_000 && b >= 55 && b <= 125) {
        const peakBonus = Math.abs(b - 90) <= 12 && Math.abs(dM - 20_000) <= 4_500 ? 600 : 0;
        return 2200 + peakBonus;
      }
      return 100;
    };

    const optResult = optimizeGapFillerSites(
      TEST_ASSET,
      [valleySam],
      CRUISE_TARGET,
      THREAT_PRESETS.cruise_missile,
      {
        presetId: 'akash_ng',
        minRadiusKm: 12,
        maxRadiusKm: 32,
        corridorLengthKm: 120,
        enforceKeepOut: true,
        keepOutMode: 'strict_standoff',
        networkedIaccs: true,
      },
      ridgeDem,
    );

    expect(optResult).not.toBeNull();
    if (!optResult) return;

    expect(optResult.totalBlindBearings).toBeGreaterThanOrEqual(5);
    expect(optResult.candidates.length).toBeGreaterThanOrEqual(1);

    const best = optResult.candidates[0];
    expect(best).toBeDefined();
    if (!best) return;
    expect(best.rank).toBe(1);
    expect(best.elevationM).toBeGreaterThan(2000);
    expect(best.blindBearingsClosed).toBeGreaterThanOrEqual(4);
    expect(best.projectedSecurityPct).toBeGreaterThan(optResult.baselineSecurityPct);
    // Ridge sits on the eastern arc (~55°..125°) overlooking the blind shadow.
    expect(best.bearingFromTargetDeg).toBeGreaterThanOrEqual(45);
    expect(best.bearingFromTargetDeg).toBeLessThanOrEqual(135);
  });
});

describe('Milestone 8 — Store Guardrails, 3-Tier Quick-Deploy & URL Compatibility', () => {
  it('marks displayed Rose as stale and clears optimizer candidate pins whenever scenario changes', () => {
    const initial = createInitialScenarioState(DEFAULT_HOTSPOT);
    const fakeRose: VulnerabilityRoseResult = {
      targetId: 'leh-afs',
      targetName: 'Leh AFS',
      corridorLengthKm: 160,
      enforceKeepOut: true,
      networkedIaccs: false,
      bearings: [],
      defendedCount: 18,
      marginalCount: 2,
      blindCount: 16,
      perimeterSecurityPct: 50,
      worstBearingDeg: 90,
      computeTimeMs: 42,
    };

    const populated = {
      ...initial,
      roseResult: fakeRose,
      roseStale: false,
      optimizerResult: {
        targetId: 'leh-afs',
        presetId: 'qrsam' as const,
        baselineDefendedCount: 18,
        baselineSecurityPct: 50,
        totalBlindBearings: 16,
        evaluatedCandidates: 24,
        candidates: [
          {
            rank: 1 as const,
            presetId: 'qrsam' as const,
            position: { lat: 34.2, lng: 77.7 },
            elevationM: 4600,
            distanceFromTargetKm: 18,
            bearingFromTargetDeg: 70,
            blindBearingsClosed: 6,
            closedBearingsDeg: [60, 70, 80, 90, 100, 110],
            baselineDefendedCount: 18,
            projectedDefendedCount: 24,
            baselineSecurityPct: 50,
            projectedSecurityPct: 66.7,
            label: 'QRSAM Ridge #1',
          },
        ],
        message: null,
        computeTimeMs: 120,
      },
    };

    // 1. Toggling IACCS marks rose stale and clears candidate pins
    const afterIaccs = toggleNetworkedIaccsInState(populated);
    expect(afterIaccs.networkedIaccs).toBe(true);
    expect(afterIaccs.simConfig.networkedIaccs).toBe(true);
    expect(afterIaccs.roseStale).toBe(true);
    expect(afterIaccs.optimizerResult).toBeNull();

    // 2. Adding a radar triggers stale guardrail
    const afterAdd = addRadarToState(populated, 'qrsam', { lat: 34.25, lng: 77.6 });
    expect(afterAdd.roseStale).toBe(true);
    expect(afterAdd.optimizerResult).toBeNull();

    // 3. Deploying an optimizer candidate adds the radar and clears candidate pins
    const cand = populated.optimizerResult.candidates[0]!;
    const afterDeploy = deployOptimizedCandidateInState(populated, cand);
    expect(afterDeploy.radars.length).toBe(populated.radars.length + 1);
    expect(afterDeploy.optimizerResult).toBeNull();
    expect(afterDeploy.roseStale).toBe(true);

    // 4. Direct invalidateRoseAndOptimizer helper works cleanly
    const invalidated = invalidateRoseAndOptimizer(populated);
    expect(invalidated.roseStale).toBe(true);
    expect(invalidated.optimizerResult).toBeNull();
  });

  it('supports both standard 2-tier and indigenous 3-tier Quick-Deploy defense templates', () => {
    const ambala = DEFENDED_TARGET_MAP['ambala_afs']!;
    const base = createInitialScenarioState(DEFAULT_HOTSPOT);

    const twoTier = quickDeployDefenseForTarget(base, ambala, 'standard_2_tier');
    const addedTwo = twoTier.radars.slice(-2);
    expect(addedTwo.map((r) => r.presetId)).toEqual(['s400', 'akash_ng']);

    const threeTier = quickDeployDefenseForTarget(base, ambala, 'indigenous_3_tier');
    const addedThree = threeTier.radars.slice(-3);
    expect(addedThree.map((r) => r.presetId)).toEqual(['kusha_m2', 'barak_8', 'qrsam']);
    expect(threeTier.defenseTemplate).toBe('indigenous_3_tier');
  });

  it('round-trips new regional IADS presets and networkedIaccs flag in #s= URLs without breaking V1 defaults', () => {
    const base = createInitialScenarioState(DEFAULT_HOTSPOT);
    const withNewPresets = quickDeployDefenseForTarget(
      toggleNetworkedIaccsInState(base, true),
      DEFENDED_TARGET_MAP['ambala_afs']!,
      'indigenous_3_tier',
    );

    const hash = encodeScenarioToHash({
      hotspotId: withNewPresets.hotspot.id,
      customTitle: 'Ambala 3-Tier IADS',
      camera: {
        center: { lat: 30.36, lng: 76.81 },
        zoom: 7.4,
        pitch: 30,
        bearing: 15,
        is3D: true,
      },
      showBrochure: true,
      target: withNewPresets.target,
      radars: withNewPresets.radars,
      threatId: withNewPresets.threatId,
      waypoints: withNewPresets.waypoints,
      networkedIaccs: true,
    });

    const decoded = decodeScenarioFromHash(hash);
    expect(decoded.kind).toBe('ok');
    if (decoded.kind !== 'ok') return;

    expect(decoded.scenario.networkedIaccs).toBe(true);
    const restoredPresets = decoded.scenario.radars.map((r) => r.presetId);
    expect(restoredPresets).toContain('kusha_m2');
    expect(restoredPresets).toContain('barak_8');
    expect(restoredPresets).toContain('qrsam');

    const restoredState = createScenarioStateFromDecoded(decoded.scenario);
    expect(restoredState.networkedIaccs).toBe(true);
    expect(restoredState.simConfig.networkedIaccs).toBe(true);
  });
});
