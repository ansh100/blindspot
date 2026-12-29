import { describe, expect, it } from 'vitest';
import {
  createRadarFromPreset,
  DEFENDED_TARGET_MAP,
  DEFENSE_TEMPLATES,
  RADAR_PRESETS,
  THREAT_PRESETS,
  validateRadarPreset,
} from '../../data';
import {
  analyzeAttackPath,
  BALLISTIC_APOGEE_SWEEP_KM,
  buildBallisticTrajectorySamples,
  canBatteryEngageThreatAtAlt,
  computeBallisticApogeeMeters,
  computeRadarPolarViewshed,
  destinationPoint,
  getSweepAxisLabel,
  getSweepAxisValues,
  haversineDistanceMeters,
  isPresetAllowedForFaction,
  runMonteCarloSimulation,
  runMultiPayloadPlayback,
  runSensitivitySweep,
  sampleRouteWaypoints,
  sampleTrajectoryAtTime,
} from '../../physics';
import type { GeoPoint, MonteCarloConfig, RadarPresetId, TargetProfile } from '../../types';
import { buildStarterStudies } from '../../utils/scenarioLibrary';
import { decodeCompactScenario, decodeScenarioFromHash, encodeScenarioToHash } from '../../utils/urlState';

const flatSampler = (): number => 220;

describe('Milestone 14: Ballistic Missile Defense (BMD) & Quasi-Ballistic Trajectories', () => {
  it('computes range-scaled parabolic MRBM & depressed quasi-SRBM trajectories with short-route guard and time interpolation', () => {
    // Range-scaled apogee scaling
    expect(computeBallisticApogeeMeters(380, 'ballistic')).toBe(159_600);
    expect(computeBallisticApogeeMeters(400, 'ballistic')).toBe(160_000);
    expect(computeBallisticApogeeMeters(250, 'ballistic')).toBe(105_000);
    expect(computeBallisticApogeeMeters(250, 'quasi_ballistic')).toBe(45_000);
    // Short-route guard (< 120 km)
    expect(computeBallisticApogeeMeters(80, 'ballistic')).toBeLessThanOrEqual(44_000);
    expect(computeBallisticApogeeMeters(40, 'quasi_ballistic')).toBeLessThanOrEqual(22_000);
    // Explicit apogee override for sensitivity sweep
    expect(computeBallisticApogeeMeters(300, 'ballistic', 70_000)).toBe(70_000);

    const delhi = DEFENDED_TARGET_MAP['hq_wac_delhi']!;
    const route: readonly GeoPoint[] = [
      destinationPoint(delhi.position, 295, 380_000),
      destinationPoint(delhi.position, 295, 190_000),
      delhi.position,
    ];
    const nodes = sampleRouteWaypoints(route, 200);
    const elevs = nodes.map(() => 220);

    const mrbmTraj = buildBallisticTrajectorySamples(nodes, elevs, THREAT_PRESETS.mrbm_ballistic);
    expect(mrbmTraj).not.toBeNull();
    if (!mrbmTraj) return;
    expect(mrbmTraj.flightProfile).toBe('ballistic');
    expect(mrbmTraj.apogeeMetersMsl).toBeGreaterThanOrEqual(155_000);
    expect(mrbmTraj.apogeeMetersMsl).toBeLessThanOrEqual(165_000);
    expect(mrbmTraj.peakReentrySpeedMps).toBeGreaterThan(2600);

    // Variable phase speed: slower near apogee than reentry dive
    const boostPt = mrbmTraj.samples[10]!;
    const apogeePt = mrbmTraj.samples[Math.floor(mrbmTraj.samples.length / 2)]!;
    const reentryPt = mrbmTraj.samples[mrbmTraj.samples.length - 12]!;
    expect(boostPt.phase).toBe('boost');
    expect(apogeePt.phase).toBe('midcourse');
    expect(reentryPt.phase).toBe('reentry');
    expect(reentryPt.speedMps).toBeGreaterThan(apogeePt.speedMps);
    expect(reentryPt.pitchDeg).toBeLessThan(-25);

    // Quasi-ballistic SRBM has lower depressed apogee & slower peak reentry than MRBM
    const srbmTraj = buildBallisticTrajectorySamples(nodes, elevs, THREAT_PRESETS.srbm_quasi);
    expect(srbmTraj).not.toBeNull();
    if (!srbmTraj) return;
    expect(srbmTraj.apogeeMetersMsl).toBeLessThan(65_000);
    expect(srbmTraj.apogeeMetersMsl).toBeGreaterThan(35_000);

    // O(log N) time-indexed interpolation matches sampled timestamps accurately
    const timeIndexed = mrbmTraj.samples.map((s) => ({
      relTimeSec: s.timeSec,
      position: s.position,
      headingDeg: s.headingDeg,
      altitudeMsl: s.altitudeMsl,
    }));
    const midTime = mrbmTraj.totalDurationSec * 0.5;
    const interp = sampleTrajectoryAtTime(timeIndexed, midTime);
    expect(interp).not.toBeNull();
    expect(interp!.altitudeMsl).toBeGreaterThan(120_000);
  });

  it('enforces minimum intercept altitude floors and BMD capability gating across viewshed, Attack, and Sim', () => {
    const delhi = DEFENDED_TARGET_MAP['hq_wac_delhi']!;
    const ad2 = createRadarFromPreset('bmd_ad2', delhi.position, 'ad2-test');
    const thaad = createRadarFromPreset('thaad', delhi.position, 'thaad-test');
    const qrsam = createRadarFromPreset('qrsam', delhi.position, 'qrsam-test');

    // Minimum floor blocks low-altitude cruise missiles on AD-2 / THAAD
    expect(canBatteryEngageThreatAtAlt(ad2, THREAT_PRESETS.cruise_missile, 500)).toBe(false);
    expect(canBatteryEngageThreatAtAlt(thaad, THREAT_PRESETS.cruise_missile, 500)).toBe(false);
    expect(canBatteryEngageThreatAtAlt(ad2, THREAT_PRESETS.mrbm_ballistic, 85_000)).toBe(true);
    expect(canBatteryEngageThreatAtAlt(thaad, THREAT_PRESETS.mrbm_ballistic, 90_000)).toBe(true);

    // Non-BMD SHORAD (QRSAM) cannot engage ballistic MRBM even within altitude ceiling
    expect(canBatteryEngageThreatAtAlt(qrsam, THREAT_PRESETS.mrbm_ballistic, 5_000)).toBe(false);
    expect(canBatteryEngageThreatAtAlt(qrsam, THREAT_PRESETS.cruise_missile, 500)).toBe(true);

    // Viewshed semantics: AD-2 paints ZERO coverage for 100 m cruise missile,
    // but paints real in-envelope coverage when mrbm_ballistic threat is active!
    const lowTarget: TargetProfile = {
      altitudeMeters: 100,
      altitudeReference: 'agl',
      rcsM2: 0.1,
      rcsPresetId: 'cruise_missile',
    };
    const aeroPolar = computeRadarPolarViewshed(ad2, lowTarget, flatSampler, {
      numRays: 36,
      numSteps: 40,
      threat: THREAT_PRESETS.cruise_missile,
    });
    expect(aeroPolar).not.toBeNull();
    const aeroVisibleCells = aeroPolar!.visibility.reduce((sum, v) => sum + v, 0);
    expect(aeroVisibleCells).toBe(0);

    const bmdPolar = computeRadarPolarViewshed(ad2, lowTarget, flatSampler, {
      numRays: 36,
      numSteps: 40,
      threat: THREAT_PRESETS.mrbm_ballistic,
    });
    expect(bmdPolar).not.toBeNull();
    const bmdVisibleCells = bmdPolar!.visibility.reduce((sum, v) => sum + v, 0);
    expect(bmdVisibleCells).toBeGreaterThan(100);

    // Deterministic Attack path: AD-2 alone produces 0 locks against a 60 m cruise missile
    const cruiseRoute: readonly GeoPoint[] = [
      destinationPoint(delhi.position, 295, 160_000),
      delhi.position,
    ];
    const cruiseAnalysis = analyzeAttackPath(
      cruiseRoute,
      [ad2],
      lowTarget,
      THREAT_PRESETS.cruise_missile,
      flatSampler,
      { sampleCount: 120 },
    );
    expect(cruiseAnalysis).not.toBeNull();
    expect(cruiseAnalysis!.verdict.level).toBe('evaded');
    expect(cruiseAnalysis!.interceptorFlights).toHaveLength(0);
  });

  it('intercepts a Mach 8.5 MRBM via 2-tier BMD (Swordfish LRTR + AD-2 + AD-1 + S-400) with on-route CPA and layered fallback', () => {
    const delhi = DEFENDED_TARGET_MAP['hq_wac_delhi']!;
    const bmdRoute: readonly GeoPoint[] = [
      destinationPoint(delhi.position, 295, 380_000),
      destinationPoint(delhi.position, 295, 190_000),
      delhi.position,
    ];
    const lrtr = createRadarFromPreset('swordfish_lrtr', destinationPoint(delhi.position, 290, 40_000), 'lrtr');
    const ad2 = createRadarFromPreset('bmd_ad2', destinationPoint(delhi.position, 325, 22_000), 'ad2');
    const ad1 = createRadarFromPreset('bmd_ad1', destinationPoint(delhi.position, 255, 14_000), 'ad1');
    const s400 = createRadarFromPreset('s400', destinationPoint(delhi.position, 115, 10_000), 's400');

    const target: TargetProfile = {
      altitudeMeters: 15000,
      altitudeReference: 'msl',
      rcsM2: THREAT_PRESETS.mrbm_ballistic.defaultRcsM2,
      rcsPresetId: 'custom',
    };

    const analysis = analyzeAttackPath(
      bmdRoute,
      [lrtr, ad2, ad1, s400],
      target,
      THREAT_PRESETS.mrbm_ballistic,
      flatSampler,
      {
        sampleCount: 240,
        networkedIaccs: true,
        defendedTarget: delhi,
        effectiveKeepOutKm: 2.5,
      },
    );
    expect(analysis).not.toBeNull();
    if (!analysis) return;
    expect(analysis.flightProfile).toBe('ballistic');
    expect(analysis.apogeeMetersMsl).toBeGreaterThan(150_000);
    expect(analysis.verdict.level).toBe('intercepted');
    expect(analysis.interceptorFlights.length).toBeGreaterThanOrEqual(1);

    // Verify 4-payload ballistic salvo uses time-indexed trajectorySamples and achieves on-route intercepts
    const salvo = runMultiPayloadPlayback(
      bmdRoute,
      [lrtr, ad2, ad1, s400],
      target,
      THREAT_PRESETS.mrbm_ballistic,
      { payloadCount: 4, decoyCount: 0, spacingMode: 'tight_3s' },
      flatSampler,
      {
        defendedTarget: delhi,
        effectiveKeepOutKm: 2.5,
        networkedIaccs: true,
        doctrine: 'shoot_shoot_look',
        seed: 777,
      },
    );
    expect(salvo).not.toBeNull();
    if (!salvo) return;
    expect(salvo.payloads).toHaveLength(4);
    expect(salvo.interceptedRealCount).toBeGreaterThanOrEqual(2);
    for (const p of salvo.payloads) {
      expect(p.flightProfile).toBe('ballistic');
      expect(p.trajectorySamples && p.trajectorySamples.length).toBeGreaterThan(10);
      if (p.interceptPosition && p.interceptTimeSec !== null && p.trajectorySamples) {
        const expectedPt = sampleTrajectoryAtTime(p.trajectorySamples, p.interceptTimeSec - p.launchTimeSec);
        expect(expectedPt).not.toBeNull();
        const errM = haversineDistanceMeters(p.interceptPosition, expectedPt!.position);
        expect(errM).toBeLessThan(600);
      }
    }

    // Layered fallback: when AD-2 has only 1 round against 3 MRBMs, lower tiers (AD-1/S-400) engage survivors
    const depletedAd2 = { ...ad2, magazineSize: 1 };
    const fallbackSalvo = runMultiPayloadPlayback(
      bmdRoute,
      [lrtr, depletedAd2, ad1, s400],
      target,
      THREAT_PRESETS.mrbm_ballistic,
      { payloadCount: 3, decoyCount: 0, spacingMode: 'tight_3s' },
      flatSampler,
      {
        defendedTarget: delhi,
        effectiveKeepOutKm: 2.5,
        networkedIaccs: true,
        doctrine: '1_shot',
        seed: 101,
      },
    );
    expect(fallbackSalvo).not.toBeNull();
    const firingBatteries = new Set(fallbackSalvo!.interceptorFlights.map((f) => f.batteryId));
    expect(firingBatteries.has('ad2')).toBe(true);
    expect(firingBatteries.has('ad1') || firingBatteries.has('s400')).toBe(true);
  });

  it('sweeps Apogee (km) [15..150] on altitude axis when ballistic threat is active', () => {
    expect(getSweepAxisValues('altitude', undefined, THREAT_PRESETS.mrbm_ballistic)).toEqual(
      BALLISTIC_APOGEE_SWEEP_KM,
    );
    expect(getSweepAxisLabel('altitude', THREAT_PRESETS.mrbm_ballistic)).toBe('Apogee (km)');
    expect(getSweepAxisLabel('altitude', THREAT_PRESETS.cruise_missile)).toBe('Altitude (AGL)');

    const delhi = DEFENDED_TARGET_MAP['hq_wac_delhi']!;
    const route: readonly GeoPoint[] = [
      destinationPoint(delhi.position, 295, 320_000),
      delhi.position,
    ];
    const lrtr = createRadarFromPreset('swordfish_lrtr', destinationPoint(delhi.position, 290, 35_000), 'lrtr');
    const ad2 = createRadarFromPreset('bmd_ad2', destinationPoint(delhi.position, 325, 20_000), 'ad2');
    const target: TargetProfile = {
      altitudeMeters: 15000,
      altitudeReference: 'msl',
      rcsM2: 0.05,
      rcsPresetId: 'custom',
    };
    const simCfg: MonteCarloConfig = {
      trials: 100,
      raidSize: 2,
      decoyCount: 0,
      arrivalMode: 'simultaneous_salvo',
      staggerIntervalSec: 12,
      doctrine: 'shoot_look_shoot',
      enforceKeepOut: true,
      keepOutMode: 'threat_aware',
      networkedIaccs: true,
      seed: 1414,
    };

    const sweep = runSensitivitySweep(
      route,
      [lrtr, ad2],
      target,
      THREAT_PRESETS.mrbm_ballistic,
      delhi,
      simCfg,
      { axis: 'altitude', trialsPerPoint: 30, values: [20, 60, 120] },
      flatSampler,
    );
    expect(sweep).not.toBeNull();
    expect(sweep!.axisLabel).toBe('Apogee (km)');
    expect(sweep!.points.map((p) => p.label)).toEqual(['20 km', '60 km', '120 km']);
    // At 20 km apogee (below AD-2 40 km exo floor), penetration should be 100%, while at 120 km AD-2 engages!
    expect(sweep!.points[0]!.penetrationRatePct).toBe(100);
    expect(sweep!.points[2]!.penetrationRatePct).toBeLessThan(100);
  });

  it('validates all 7 faction-locked BMD presets, 4 BMD templates, Delhi BMD Starter Study, and #s= URL round-trip', () => {
    const bmdIds: readonly RadarPresetId[] = [
      'swordfish_lrtr',
      'bmd_ad1',
      'bmd_ad2',
      'an_tpy2',
      'thaad',
      'hq19',
      's500_bmd',
    ];
    for (const pid of bmdIds) {
      const p = RADAR_PRESETS[pid];
      expect(validateRadarPreset(p)).toBe(true);
      expect(p.maxElevationDeg).toBe(85);
    }

    // Strict faction lock checks on BMD presets
    expect(isPresetAllowedForFaction('bmd_ad2', 'india', false)).toBe(true);
    expect(isPresetAllowedForFaction('bmd_ad2', 'pakistan', false)).toBe(false);
    expect(isPresetAllowedForFaction('bmd_ad2', 'china', false)).toBe(false);
    expect(isPresetAllowedForFaction('thaad', 'nato', false)).toBe(true);
    expect(isPresetAllowedForFaction('thaad', 'india', false)).toBe(false);
    expect(isPresetAllowedForFaction('hq19', 'china', false)).toBe(true);
    expect(isPresetAllowedForFaction('hq19', 'india', false)).toBe(false);
    expect(isPresetAllowedForFaction('s500_bmd', 'russia', false)).toBe(true);
    expect(isPresetAllowedForFaction('s500_bmd', 'nato', false)).toBe(false);

    // All 4 BMD templates obey faction lock
    for (const tid of ['india_bmd_2tier', 'nato_bmd_shield', 'pla_bmd_shield', 'russia_bmd_shield'] as const) {
      const tmpl = DEFENSE_TEMPLATES[tid];
      for (const site of tmpl.sites) {
        expect(isPresetAllowedForFaction(site.presetId, tmpl.faction, false)).toBe(true);
      }
    }

    // 6th Starter Study decodes cleanly and runs Monte Carlo with BMD interceptions
    const starters = buildStarterStudies();
    const delhiStudy = starters.find((s) => s.id === 'starter-delhi-bmd');
    expect(delhiStudy).toBeDefined();
    const decoded = decodeCompactScenario(delhiStudy!.compact);
    expect(decoded.kind).toBe('ok');
    if (decoded.kind !== 'ok') return;
    expect(decoded.scenario.threatId).toBe('mrbm_ballistic');
    expect(decoded.scenario.radars.some((r) => r.presetId === 'bmd_ad2')).toBe(true);

    const mc = runMonteCarloSimulation(
      decoded.scenario.waypoints,
      decoded.scenario.radars,
      decoded.scenario.target,
      THREAT_PRESETS.mrbm_ballistic,
      DEFENDED_TARGET_MAP['hq_wac_delhi']!,
      {
        trials: 100,
        raidSize: 4,
        decoyCount: 0,
        arrivalMode: 'simultaneous_salvo',
        staggerIntervalSec: 12,
        doctrine: 'shoot_shoot_look',
        enforceKeepOut: true,
        keepOutMode: 'threat_aware',
        networkedIaccs: true,
        seed: 4242,
      },
      flatSampler,
    );
    expect(mc).not.toBeNull();
    expect(mc!.meanInterceptorsFired).toBeGreaterThan(0);

    // #s= URL round-trip for ballistic threat + BMD presets
    const hash = encodeScenarioToHash({
      hotspotId: 'delhi_ncr',
      customTitle: 'BMD Round-Trip',
      camera: { center: { lat: 28.58, lng: 77.15 }, zoom: 6.5, pitch: 0, bearing: 0, is3D: false },
      showBrochure: true,
      networkedIaccs: true,
      atmosphere: 'standard',
      target: { altitudeMeters: 15000, altitudeReference: 'msl', rcsM2: 0.05, rcsPresetId: 'custom' },
      radars: bmdIds.map((pid, i) =>
        createRadarFromPreset(pid, { lat: 28.5 + i * 0.05, lng: 77.1 + i * 0.05 }, `rt-${pid}`),
      ),
      threatId: 'mrbm_ballistic',
      waypoints: decoded.scenario.waypoints,
    });
    const rt = decodeScenarioFromHash(hash);
    expect(rt.kind).toBe('ok');
    if (rt.kind === 'ok') {
      expect(rt.scenario.threatId).toBe('mrbm_ballistic');
      expect(rt.scenario.radars.map((r) => r.presetId)).toEqual(bmdIds);
    }
  });
});
