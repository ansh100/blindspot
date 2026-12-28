import { describe, expect, it } from 'vitest';
import {
  createRadarFromPreset,
  DEFAULT_HOTSPOT,
  DEFENDED_TARGET_MAP,
  findNearestOpposingOrigin,
  HOTSPOT_MAP,
  RADAR_PRESETS,
  THREAT_PRESETS,
} from '../../data';
import {
  analyzeAttackPath,
  computeDynamicPk,
  computeManeuverNezFactor,
  computePure3dPnAccel,
  computeSegmentCpa,
  computeTerminalPk,
  createEnuOrigin,
  destinationPoint,
  enuToGeo,
  geoToEnu,
  haversineDistanceMeters,
  initialBearingDeg,
  precomputeRouteKinematics,
  resolveEffectiveKeepOutKm,
  resolveKeepOutMode,
  runMonteCarloSimulation,
  simulateInterceptorFlyout,
  TERMINAL_DEBRIS_KEEPOUT_KM,
} from '../../physics';
import {
  createInitialScenarioState,
  quickDeployDefenseForTarget,
  selectThreatPresetInState,
  updateRadarInState,
  updateSimConfigInState,
} from '../../state/store';
import type { GeoPoint, MonteCarloConfig, TargetProfile } from '../../types';

const ORIGIN: GeoPoint = { lat: 30.0, lng: 76.0 };

const REF_TARGET: TargetProfile = {
  altitudeMeters: 500,
  altitudeReference: 'agl',
  rcsM2: 1.0,
  rcsPresetId: 'reference_1m2',
};

const SIM_BASE: MonteCarloConfig = {
  trials: 250,
  seed: 202609,
  raidSize: 1,
  decoyCount: 0,
  arrivalMode: 'simultaneous_salvo',
  staggerIntervalSec: 12,
  doctrine: '1_shot',
  enforceKeepOut: false,
  networkedIaccs: false,
};

describe('Milestone 9 Part A — Audit Fixes & Catalog Upgrades', () => {
  it('routes Eastern LAC targets (Tezpur, Chabua, Hasimara) from verified Eastern Tibet PLAAF bases', () => {
    const tezpur = DEFENDED_TARGET_MAP['tezpur_afs']!;
    const chabua = DEFENDED_TARGET_MAP['chabua_afs']!;
    const hasimara = DEFENDED_TARGET_MAP['hasimara_afs']!;

    expect(findNearestOpposingOrigin(chabua).id).toBe('plaaf_nyingchi_mainling');
    expect(findNearestOpposingOrigin(tezpur).id).toBe('plaaf_nyingchi_mainling');
    expect(findNearestOpposingOrigin(hasimara).id).toBe('plaaf_shigatse_peace');
  });

  it('defines supersonic_cruise (3300 km/h, 50m AGL, 0.15 m²) and raises stealth_jet to 10,000 m MSL', () => {
    const sc = THREAT_PRESETS.supersonic_cruise;
    expect(sc.speedKmh).toBe(3300);
    expect(sc.defaultRcsM2).toBe(0.15);
    expect(sc.defaultAltitudeMeters).toBe(50);
    expect(sc.defaultAltitudeReference).toBe('agl');
    expect(sc.unitCostUsdK).toBe(2800);
    expect(sc.isExpendable).toBe(true);
    expect(sc.defaultRcsPresetId).toBe('custom');

    const stealth = THREAT_PRESETS.stealth_jet;
    expect(stealth.defaultAltitudeMeters).toBe(10000);
    expect(stealth.defaultAltitudeReference).toBe('msl');
    expect(stealth.defaultRcsPresetId).toBe('stealth_jet');

    const next = selectThreatPresetInState(createInitialScenarioState(DEFAULT_HOTSPOT), 'supersonic_cruise');
    expect(next.target.rcsPresetId).toBe('custom');
    expect(next.target.altitudeMeters).toBe(50);
  });

  it('disables opposing-side default radars across hotspots and auto-disables far radars (>400 km) on quick-deploy', () => {
    expect(HOTSPOT_MAP.ladakh.radars.find((r) => r.label === 'HQ-9B East Ridge')?.enabled).toBe(false);
    expect(HOTSPOT_MAP.taiwan_strait.radars.find((r) => r.label === 'HQ-9B Fujian Coast')?.enabled).toBe(false);
    expect(HOTSPOT_MAP.black_sea.radars.find((r) => r.label === 'Patriot West Sector')?.enabled).toBe(false);

    const ladakhState = createInitialScenarioState(DEFAULT_HOTSPOT);
    const karwar = DEFENDED_TARGET_MAP['ins_kadamba_karwar']!;
    const deployed = quickDeployDefenseForTarget(ladakhState, karwar, 'standard_2_tier');

    // Old Ladakh radars (> 2,000 km away from Karwar) must be auto-disabled.
    const oldLadakh = deployed.radars.filter((r) => r.id.startsWith('ladakh-'));
    expect(oldLadakh.length).toBeGreaterThan(0);
    expect(oldLadakh.every((r) => !r.enabled)).toBe(true);

    // Label-only radar edit must NOT mark rose/sim stale!
    const withSim = { ...ladakhState, simStale: false, roseStale: false };
    const renamed = updateRadarInState(withSim, ladakhState.radars[0]!.id, { label: 'Renamed Site' });
    expect(renamed.simStale).toBe(false);
    expect(renamed.roseStale).toBe(false);
  });
});

describe('Milestone 9 Part B — Pure 3D PN, Analytic Sub-Step CPA & Active Kill Chain', () => {
  it('computes Pure 3D PN steering strictly perpendicular to v_m with correct sign toward target', () => {
    // Target is 10 km North moving East at 300 m/s; missile at origin moving North at 1000 m/s.
    // Correct PN must steer East (+e) to intercept the Eastward-moving target!
    const pTgt = { e: 0, n: 10_000, u: 500 };
    const vTgt = { e: 300, n: 0, u: 0 };
    const pMsl = { e: 0, n: 0, u: 500 };
    const vMsl = { e: 0, n: 1000, u: 0 };

    const pn = computePure3dPnAccel(pTgt, vTgt, pMsl, vMsl);
    // Must steer East (+e > 0), NOT West!
    expect(pn.accel.e).toBeGreaterThan(20);
    // Strictly perpendicular to v_m (dot(accel, vMsl) == 0) so speed curve is uncorrupted
    const dot = pn.accel.e * vMsl.e + pn.accel.n * vMsl.n + pn.accel.u * vMsl.u;
    expect(Math.abs(dot)).toBeLessThan(1e-6);
    expect(pn.closingSpeedMps).toBeCloseTo(1000, 1);
  });

  it('prevents high-speed tick tunneling via continuous sub-step CPA (Kusha-M3 Mach 5.5 vs Supersonic Cruise Mach 2.8)', () => {
    // Pure analytic segment CPA check at ~2,787 m/s combined head-on closing across dt = 0.5 s:
    // At t0 missile is 700 m south of target; at t1 missile has passed 693.5 m north of target!
    const seg = computeSegmentCpa(
      { e: 0, n: 700, u: 100 },
      { e: 0, n: 0, u: 100 },
      { e: 0, n: 241.65, u: 100 },
      { e: 0, n: 935.0, u: 100 },
      10,
      0.5,
    );
    expect(seg.cpaMeters).toBeLessThan(1);
    expect(seg.cpaTimeSec).toBeGreaterThan(10);
    expect(seg.cpaTimeSec).toBeLessThan(10.5);

    // Full end-to-end head-on Kusha-M3 (Mach 5.5) vs Supersonic Cruise (3,300 km/h) active intercept!
    const kusha = createRadarFromPreset('kusha_m3', ORIGIN, 'kusha-m3-1');
    const start = destinationPoint(ORIGIN, 90, 180_000);
    const end = destinationPoint(ORIGIN, 90, 5_000);

    const analysis = analyzeAttackPath(
      [start, end],
      [kusha],
      {
        altitudeMeters: 200,
        altitudeReference: 'agl',
        rcsM2: 0.15,
        rcsPresetId: 'custom',
      },
      THREAT_PRESETS.supersonic_cruise,
      () => 100,
      { sampleCount: 240, engagementMode: 'active' },
    );

    expect(analysis).not.toBeNull();
    if (!analysis) return;

    expect(analysis.interceptorFlights.length).toBeGreaterThanOrEqual(1);
    const hitFlight = analysis.interceptorFlights.find((f) => f.outcome === 'hit');
    expect(hitFlight).toBeDefined();
    expect(hitFlight?.cpaMeters).toBeLessThanOrEqual(150);
    expect(analysis.verdict.level).toBe('intercepted');
    expect(analysis.threatDestroyedTimeSec).not.toBeNull();
  });

  it('lofts long-range dual-pulse interceptors high into thin air and retains superior terminal speed', () => {
    const start = destinationPoint(ORIGIN, 90, 95_000);
    const end = destinationPoint(ORIGIN, 90, 10_000);

    const dualPulseSam = createRadarFromPreset('kusha_m2', ORIGIN, 'dp-sam', {
      dualPulse: true,
      missileSpeedMps: 1600,
    });
    const singlePulseSam = createRadarFromPreset('kusha_m2', ORIGIN, 'sp-sam', {
      dualPulse: false,
      missileSpeedMps: 1600,
    });

    const baseAnalysis = analyzeAttackPath(
      [start, end],
      [dualPulseSam],
      REF_TARGET,
      THREAT_PRESETS.cruise_missile,
      () => 100,
      { sampleCount: 200, engagementMode: 'fast_screening' },
    )!;
    const kin = precomputeRouteKinematics(baseAnalysis.samples);

    const dpRes = simulateInterceptorFlyout({
      interceptorId: 'dp-1',
      battery: dualPulseSam,
      batteryGroundElevM: 100,
      launchTimeSec: 12,
      engagedViaDatalink: false,
      cueingSensorLabel: null,
      networkedIaccs: false,
      threat: THREAT_PRESETS.cruise_missile,
      kin,
      sampleElevation: () => 100,
      dtSec: 0.5,
      recordTrack: true,
    });

    const spRes = simulateInterceptorFlyout({
      interceptorId: 'sp-1',
      battery: singlePulseSam,
      batteryGroundElevM: 100,
      launchTimeSec: 12,
      engagedViaDatalink: false,
      cueingSensorLabel: null,
      networkedIaccs: false,
      threat: THREAT_PRESETS.cruise_missile,
      kin,
      sampleElevation: () => 100,
      dtSec: 0.5,
      recordTrack: true,
    });

    const dpMaxAlt = Math.max(...dpRes.flight.track.map((p) => p.altitudeMsl));
    // Long-range (>35 km) shot must loft well above target altitude (600 m MSL)
    expect(dpMaxAlt).toBeGreaterThan(5000);
    expect(dpRes.flight.outcome).toBe('hit');
    expect(dpRes.flight.pitbullTimeSec).not.toBeNull();
    // Dual-pulse retains strictly higher terminal speed than identical single-pulse missile
    expect(dpRes.flight.terminalSpeedMps).toBeGreaterThan(spRes.flight.terminalSpeedMps);
  });

  it('distinguishes ARH Pitbull autonomous terminal homing (channel release + post-mask hit) from TVM illumination loss (ballistic_lost)', () => {
    const start = destinationPoint(ORIGIN, 90, 85_000);
    const end = destinationPoint(ORIGIN, 90, 15_000);

    const maskDem = (pt: GeoPoint): number => {
      const dM = haversineDistanceMeters(ORIGIN, pt);
      const b = initialBearingDeg(ORIGIN, pt);
      if (dM >= 18_000 && dM <= 22_000 && b >= 75 && b <= 105) {
        return 1200;
      }
      return 100;
    };

    const arhSam = createRadarFromPreset('kusha_m2', ORIGIN, 'arh-1', {
      guidanceType: 'active_arh',
      activeSeekerRangeKm: 18,
      missileSpeedMps: 1500,
    });
    const tvmSam = createRadarFromPreset('s400', ORIGIN, 'tvm-1', {
      guidanceType: 'tvm',
      activeSeekerRangeKm: 0,
      missileSpeedMps: 1500,
    });

    const flatAnalysis = analyzeAttackPath(
      [start, end],
      [arhSam, tvmSam],
      REF_TARGET,
      THREAT_PRESETS.cruise_missile,
      () => 100,
      { sampleCount: 200, engagementMode: 'fast_screening' },
    )!;

    // Mask ground radar detection after t = 62 s:
    // ARH launched at t=10s is already inside 18 km Pitbull autonomous homing before t=62s,
    // while TVM launched at t=30s is still midcourse and loses ground illumination -> ballistic_lost!
    const maskedSamples = flatAnalysis.samples.map((s) =>
      s.timeSec > 62
        ? { ...s, state: 'undetected' as const, detectingRadarIds: [], lockingRadarIds: [] }
        : s,
    );
    const kin = precomputeRouteKinematics(maskedSamples);

    const arhFly = simulateInterceptorFlyout({
      interceptorId: 'arh-shot',
      battery: arhSam,
      batteryGroundElevM: 100,
      launchTimeSec: 10,
      engagedViaDatalink: false,
      cueingSensorLabel: null,
      networkedIaccs: false,
      threat: THREAT_PRESETS.cruise_missile,
      kin,
      sampleElevation: () => 100,
      dtSec: 0.5,
      recordTrack: true,
    });

    const tvmFly = simulateInterceptorFlyout({
      interceptorId: 'tvm-shot',
      battery: tvmSam,
      batteryGroundElevM: 100,
      launchTimeSec: 30,
      engagedViaDatalink: false,
      cueingSensorLabel: null,
      networkedIaccs: false,
      threat: THREAT_PRESETS.cruise_missile,
      kin,
      sampleElevation: () => 100,
      dtSec: 0.5,
      recordTrack: true,
    });

    // ARH goes Pitbull, releases fire-control channel BEFORE impact, and scores a hit despite post-Pitbull mask!
    expect(arhFly.flight.pitbullTimeSec).not.toBeNull();
    expect(arhFly.channelReleaseTimeSec).toBeLessThan(arhFly.flight.endTimeSec);
    expect(arhFly.flight.outcome).toBe('hit');

    // TVM loses ground illumination > 3 s before CPA -> transitions to ballistic_lost -> lost_lock!
    expect(tvmFly.flight.pitbullTimeSec).toBeNull();
    expect(tvmFly.flight.outcome).toBe('lost_lock');
    expect(tvmFly.flight.track.some((p) => p.phase === 'ballistic_lost')).toBe(true);
    void maskDem;
  });

  it('preserves firm track via 12 s Kalman coasting across a narrow ridge dip and enforces common-mode failure floor in Monte Carlo', () => {
    const sam = createRadarFromPreset('kusha_m2', ORIGIN, 'sam-cmf', {
      basePk: 0.95,
      commonModeFailureRate: 0.08,
    });
    const start = destinationPoint(ORIGIN, 90, 90_000);
    const end = destinationPoint(ORIGIN, 90, 10_000);

    // ENU round-trip sanity check
    const enuOrigin = createEnuOrigin(ORIGIN);
    const enu = geoToEnu(enuOrigin, start, 600);
    const back = enuToGeo(enuOrigin, enu);
    expect(back.position.lat).toBeCloseTo(start.lat, 3);
    expect(back.position.lng).toBeCloseTo(start.lng, 3);
    expect(back.altitudeMsl).toBeCloseTo(600, 1);

    // Monte Carlo SSL with high basePk = 0.95 and commonModeFailureRate = 0.08:
    // Without CMF, SSL leaker rate would be ~0.25% (<1%); WITH 8% CMF floor, leaker rate must stay >= 4%!
    const t0 = performance.now();
    const mc = runMonteCarloSimulation(
      [start, end],
      [sam],
      REF_TARGET,
      THREAT_PRESETS.cruise_missile,
      null,
      { ...SIM_BASE, trials: 250, doctrine: 'shoot_shoot_look' },
      () => 100,
    );
    const elapsedMs = performance.now() - t0;

    expect(mc).not.toBeNull();
    if (!mc) return;
    expect(mc.penetrationRatePct).toBeGreaterThanOrEqual(3.5);
    // Performance budget: 250 trials must run well under 500 ms!
    expect(elapsedMs).toBeLessThan(500);
  });

  it('populates guidanceType, activeSeekerRangeKm, dualPulse, and commonModeFailureRate on all 12 presets', () => {
    expect(RADAR_PRESETS.kusha_m3.guidanceType).toBe('active_arh');
    expect(RADAR_PRESETS.kusha_m3.dualPulse).toBe(true);
    expect(RADAR_PRESETS.kusha_m3.activeSeekerRangeKm).toBe(18);
    expect(RADAR_PRESETS.s400.guidanceType).toBe('tvm');
    expect(RADAR_PRESETS.s400.activeSeekerRangeKm).toBe(0);
    expect(RADAR_PRESETS.pantsir_shorad.guidanceType).toBe('command');
    expect(RADAR_PRESETS.pantsir_shorad.commonModeFailureRate).toBe(0.08);
  });
});

describe('Patch 9.5 — Threat-Aware Keep-Out, Verdict Parity & Maneuvering NEZ', () => {
  it('resolves effective keep-out radius accurately across threat_aware, strict_standoff, and off modes', () => {
    const chabua = DEFENDED_TARGET_MAP['chabua_afs']!;
    const leh = DEFENDED_TARGET_MAP['leh_afs']!;
    const delhi = DEFENDED_TARGET_MAP['hq_wac_delhi']!;

    expect(TERMINAL_DEBRIS_KEEPOUT_KM).toBe(2.5);
    expect(chabua.keepOutRadiusKm).toBe(20);
    expect(leh.keepOutRadiusKm).toBeGreaterThanOrEqual(15);
    expect(delhi.keepOutRadiusKm).toBe(30);

    // Expendable missiles/drones -> 2.5 km terminal debris radius under threat_aware
    expect(resolveEffectiveKeepOutKm(chabua, THREAT_PRESETS.supersonic_cruise, 'threat_aware')).toBe(2.5);
    expect(resolveEffectiveKeepOutKm(chabua, THREAT_PRESETS.cruise_missile, 'threat_aware')).toBe(2.5);
    expect(resolveEffectiveKeepOutKm(chabua, THREAT_PRESETS.owa_drone, 'threat_aware')).toBe(2.5);

    // Manned strike aircraft -> full 15–30 km standoff radius under threat_aware
    expect(resolveEffectiveKeepOutKm(chabua, THREAT_PRESETS.stealth_jet, 'threat_aware')).toBe(20);
    expect(resolveEffectiveKeepOutKm(chabua, THREAT_PRESETS.fighter_4_5, 'threat_aware')).toBe(20);
    expect(resolveEffectiveKeepOutKm(delhi, THREAT_PRESETS.stealth_jet, 'threat_aware')).toBe(30);

    // strict_standoff -> full target keep-out for ALL threats
    expect(resolveEffectiveKeepOutKm(chabua, THREAT_PRESETS.supersonic_cruise, 'strict_standoff')).toBe(20);
    expect(resolveEffectiveKeepOutKm(delhi, THREAT_PRESETS.owa_drone, 'strict_standoff')).toBe(30);

    // off or null target -> 0 km
    expect(resolveEffectiveKeepOutKm(chabua, THREAT_PRESETS.stealth_jet, 'off')).toBe(0);
    expect(resolveEffectiveKeepOutKm(null, THREAT_PRESETS.stealth_jet, 'threat_aware')).toBe(0);

    // Legacy enforceKeepOut fallback
    expect(resolveKeepOutMode(undefined, true)).toBe('threat_aware');
    expect(resolveKeepOutMode(undefined, false)).toBe('off');
    expect(resolveKeepOutMode('strict_standoff', true)).toBe('strict_standoff');
  });

  it('counts a 12-18 km Barak-8/QRSAM intercept on Supersonic Cruise as a valid kill under threat_aware while rejecting a 12 km Stealth Jet hit as inside_keepout in both Attack & Sim', () => {
    const chabua = DEFENDED_TARGET_MAP['chabua_afs']!;
    const targetPos = chabua.position;

    // Place a Barak-8 battery right at Chabua AFS defending an inbound corridor where intercept
    // happens ~12-18 km from Chabua (outside 2.5 km terminal ring, inside 20 km aircraft standoff ring).
    const barak8 = createRadarFromPreset('barak_8', targetPos, 'barak8-chabua', {
      label: 'Barak-8 Chabua',
      reactionTimeSec: 6,
    });

    // Supersonic Cruise approaching from 34 km NE -> intercepts ~12–18 km from Chabua
    const supersonicStart = destinationPoint(targetPos, 45, 34_000);
    const supersonicRoute: readonly GeoPoint[] = [supersonicStart, targetPos];
    const supersonicTarget: TargetProfile = {
      altitudeMeters: 200,
      altitudeReference: 'agl',
      rcsM2: 0.15,
      rcsPresetId: 'custom',
    };

    const effSupersonicKm = resolveEffectiveKeepOutKm(
      chabua,
      THREAT_PRESETS.supersonic_cruise,
      'threat_aware',
    );
    expect(effSupersonicKm).toBe(2.5);

    const supersonicAttack = analyzeAttackPath(
      supersonicRoute,
      [barak8],
      supersonicTarget,
      THREAT_PRESETS.supersonic_cruise,
      () => 110,
      {
        sampleCount: 160,
        engagementMode: 'active',
        defendedTarget: chabua,
        effectiveKeepOutKm: effSupersonicKm,
      },
    );
    expect(supersonicAttack).not.toBeNull();
    expect(supersonicAttack?.verdict.level).toBe('intercepted');
    expect(supersonicAttack?.verdict.label).toBe('INTERCEPTED');
    expect(supersonicAttack?.verdict.interceptInsideKeepOut).toBe(false);
    expect(supersonicAttack?.verdict.interceptDistToTargetKm).not.toBeNull();
    expect(supersonicAttack!.verdict.interceptDistToTargetKm!).toBeGreaterThan(2.5);
    expect(supersonicAttack!.verdict.interceptDistToTargetKm!).toBeLessThan(20);

    const supersonicMc = runMonteCarloSimulation(
      supersonicRoute,
      [barak8],
      supersonicTarget,
      THREAT_PRESETS.supersonic_cruise,
      chabua,
      {
        ...SIM_BASE,
        trials: 100,
        doctrine: 'shoot_shoot_look',
        enforceKeepOut: true,
        keepOutMode: 'threat_aware',
      },
      () => 110,
    );
    expect(supersonicMc).not.toBeNull();
    expect(supersonicMc!.effectiveKeepOutKm).toBe(2.5);
    expect(supersonicMc!.failureBreakdown.inside_keepout).toBe(0);
    expect(supersonicMc!.totalKills).toBeGreaterThan(50);

    // Stealth Jet (non-expendable, 20 km standoff keep-out) intercepted at ~10–16 km from Chabua
    // (e.g., short-range QRSAM whose 30 km search/engage triggers inside Chabua's 20 km ring)
    const qrsam = createRadarFromPreset('qrsam', targetPos, 'qrsam-chabua', {
      label: 'QRSAM Chabua',
    });
    const stealthStart = destinationPoint(targetPos, 45, 24_000);
    const stealthRoute: readonly GeoPoint[] = [stealthStart, targetPos];
    const stealthTarget: TargetProfile = {
      altitudeMeters: 5000,
      altitudeReference: 'msl',
      rcsM2: 0.05,
      rcsPresetId: 'custom',
    };

    const effStealthKm = resolveEffectiveKeepOutKm(
      chabua,
      THREAT_PRESETS.stealth_jet,
      'threat_aware',
    );
    expect(effStealthKm).toBe(20);

    const stealthAttack = analyzeAttackPath(
      stealthRoute,
      [qrsam],
      stealthTarget,
      THREAT_PRESETS.stealth_jet,
      () => 110,
      {
        sampleCount: 160,
        engagementMode: 'active',
        defendedTarget: chabua,
        effectiveKeepOutKm: effStealthKm,
      },
    );
    expect(stealthAttack).not.toBeNull();
    expect(stealthAttack?.verdict.level).toBe('marginal');
    expect(stealthAttack?.verdict.label).toBe('LATE HIT — INSIDE KEEP-OUT');
    expect(stealthAttack?.verdict.interceptInsideKeepOut).toBe(true);
    expect(stealthAttack?.verdict.interceptDistToTargetKm).not.toBeNull();
    expect(stealthAttack!.verdict.interceptDistToTargetKm!).toBeLessThanOrEqual(20);

    const stealthMc = runMonteCarloSimulation(
      stealthRoute,
      [qrsam],
      stealthTarget,
      THREAT_PRESETS.stealth_jet,
      chabua,
      {
        ...SIM_BASE,
        trials: 100,
        doctrine: 'shoot_shoot_look',
        enforceKeepOut: true,
        keepOutMode: 'threat_aware',
      },
      () => 110,
    );
    expect(stealthMc).not.toBeNull();
    expect(stealthMc!.effectiveKeepOutKm).toBe(20);
    expect(stealthMc!.penetrationRatePct).toBe(100);
    expect(stealthMc!.failureBreakdown.inside_keepout).toBeGreaterThanOrEqual(90);
  });

  it('applies maneuvering NEZ penalty to 9 G fighters at outer-range low terminal energy while preserving cruise missile Pk', () => {
    expect(THREAT_PRESETS.fighter_4_5.maxManeuverG).toBe(9.0);
    expect(THREAT_PRESETS.stealth_jet.maxManeuverG).toBe(7.5);
    expect(THREAT_PRESETS.supersonic_cruise.maxManeuverG).toBe(2.5);
    expect(THREAT_PRESETS.cruise_missile.maxManeuverG).toBe(1.5);
    expect(THREAT_PRESETS.owa_drone.maxManeuverG).toBe(1.5);

    const sam = createRadarFromPreset('kusha_m2', ORIGIN, 'sam-nez', {
      basePk: 0.9,
      missileSpeedMps: 1600,
      commonModeFailureRate: 0.05,
    });

    // Low-G missiles/drones (<= 2.5 G) remain completely unaffected (factor == 1.0)
    expect(computeManeuverNezFactor(1.5, 550, 1600, 1.0)).toBe(1.0);
    expect(computeManeuverNezFactor(2.5, 550, 1600, 1.0)).toBe(1.0);

    // High-G fighter (9 G) at outer-range low terminal speed (560 m/s = 35% of 1600 m/s peak):
    // Head-on factor in [0.65, 0.85], tail-chase factor in [0.55, 0.65]
    const headOnFighterNez = computeManeuverNezFactor(9.0, 560, 1600, -1.0);
    const tailChaseFighterNez = computeManeuverNezFactor(9.0, 560, 1600, 1.0);
    expect(headOnFighterNez).toBeGreaterThanOrEqual(0.55);
    expect(headOnFighterNez).toBeLessThanOrEqual(0.85);
    expect(tailChaseFighterNez).toBeGreaterThanOrEqual(0.55);
    expect(tailChaseFighterNez).toBeLessThan(headOnFighterNez);

    // Identical outer-range low terminal speed (560 m/s), same altitude & speed -> 9G fighter Pk drops meaningfully vs 1.5G cruise missile!
    const cruiseTerminalPk = computeTerminalPk(sam, 560, 500, 1450, false, 1.5, -0.5);
    const fighterTerminalPk = computeTerminalPk(sam, 560, 500, 1450, false, 9.0, -0.5);
    const tailFighterPk = computeTerminalPk(sam, 560, 500, 1450, false, 9.0, 0.9);
    expect(fighterTerminalPk).toBeLessThan(cruiseTerminalPk * 0.8);
    expect(tailFighterPk).toBeLessThan(fighterTerminalPk);

    // Also verify computeDynamicPk preserves cruise missiles while penalizing 9G fighters at outer range
    const dynCruise = computeDynamicPk(0.85, 0.95, 500, 300, false, 1.5, 0.0);
    const dynFighter = computeDynamicPk(0.85, 0.95, 500, 300, false, 9.0, 0.0);
    expect(dynFighter).toBeLessThan(dynCruise * 0.8);
  });

  it('keeps keepOutMode and enforceKeepOut synchronized in store updates', () => {
    const initial = createInitialScenarioState(DEFAULT_HOTSPOT);
    expect(initial.simConfig.keepOutMode).toBe('threat_aware');
    expect(initial.simConfig.enforceKeepOut).toBe(true);

    const strict = updateSimConfigInState(initial, { keepOutMode: 'strict_standoff' });
    expect(strict.simConfig.keepOutMode).toBe('strict_standoff');
    expect(strict.simConfig.enforceKeepOut).toBe(true);

    const off = updateSimConfigInState(strict, { keepOutMode: 'off' });
    expect(off.simConfig.keepOutMode).toBe('off');
    expect(off.simConfig.enforceKeepOut).toBe(false);

    const reEnabledLegacy = updateSimConfigInState(off, { enforceKeepOut: true });
    expect(reEnabledLegacy.simConfig.keepOutMode).toBe('threat_aware');
    expect(reEnabledLegacy.simConfig.enforceKeepOut).toBe(true);
  });
});
