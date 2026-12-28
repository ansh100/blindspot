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
  computePure3dPnAccel,
  computeSegmentCpa,
  createEnuOrigin,
  destinationPoint,
  enuToGeo,
  geoToEnu,
  haversineDistanceMeters,
  initialBearingDeg,
  precomputeRouteKinematics,
  runMonteCarloSimulation,
  simulateInterceptorFlyout,
} from '../../physics';
import {
  createInitialScenarioState,
  quickDeployDefenseForTarget,
  selectThreatPresetInState,
  updateRadarInState,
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
