import { describe, expect, it } from 'vitest';
import { createRadarFromPreset, THREAT_PRESETS } from '../../data';
import {
  analyzeAttackPath,
  BAND_SPJ_RANGE_FACTOR,
  computeJammingRangeFactor,
  computeKnifeEdgeRangeFactor,
  computeRadarPolarViewshed,
  computeSpjRangeFactor,
  destinationPoint,
  evaluateJammerOnRadar,
  hasJammerToRadarLos,
  haversineDistanceMeters,
  initialBearingDeg,
  jammerRangeFactorForAzimuth,
  MAINLOBE_MAX_FACTOR,
  MAINLOBE_MIN_FACTOR,
  RADAR_BAND_WAVELENGTH_M,
  runMonteCarloSimulation,
  SIDELOBE_MAX_FACTOR,
  SIDELOBE_MIN_FACTOR,
  TERRARIUM_TILE_SIZE,
  type ElevationSampler,
} from '../../physics';
import type {
  GeoPoint,
  MonteCarloConfig,
  StandoffJammer,
  TargetProfile,
  WorkerResponse,
} from '../../types';
import { decodeScenarioFromHash, encodeScenarioToHash } from '../../utils/urlState';
import { TerrariumTileCache, type TileLoader } from '../../workers/tileCache';
import { ViewshedWorkerEngine } from '../../workers/viewshedEngine';

const FLAT_TERRAIN: ElevationSampler = () => 0;

function makeTarget(altitudeMeters: number, rcsM2 = 1.0): TargetProfile {
  return {
    altitudeMeters,
    altitudeReference: 'msl',
    rcsM2,
    rcsPresetId: 'custom',
  };
}

function makeSimConfig(overrides: Partial<MonteCarloConfig> = {}): MonteCarloConfig {
  return {
    trials: 100,
    seed: 1337,
    raidSize: 4,
    decoyCount: 0,
    arrivalMode: 'simultaneous_salvo',
    staggerIntervalSec: 15,
    doctrine: 'shoot_shoot_look',
    enforceKeepOut: true,
    keepOutMode: 'threat_aware',
    networkedIaccs: true,
    seadArmCount: 0,
    ...overrides,
  };
}

describe('Bullington knife-edge ridge diffraction (ITU-R P.526)', () => {
  it('guards tiny step distances and early-exits hard mountain shadows (nu > 2.5)', () => {
    expect(computeKnifeEdgeRangeFactor(15, 0.5, 10_000, 'vhf')).toBe(0);
    expect(computeKnifeEdgeRangeFactor(15, 10_000, 0.5, 'vhf')).toBe(0);
    expect(computeKnifeEdgeRangeFactor(0, 10_000, 10_000, 'vhf')).toBe(1);
    expect(computeKnifeEdgeRangeFactor(-20, 10_000, 10_000, 'x')).toBe(1);

    // Tall 400 m obstacle at 20 km -> nu >> 2.5 across all bands -> hard shadow 0
    expect(computeKnifeEdgeRangeFactor(400, 20_000, 20_000, 'vhf')).toBe(0);
    expect(computeKnifeEdgeRangeFactor(400, 20_000, 20_000, 'x')).toBe(0);
  });

  it('bends VHF over gentle grazing ridges while hard-shadowing X-band fire control', () => {
    // 55 m excess ridge at d1 = 20 km, d2 = 20 km:
    // VHF (lambda = 1.5 m): nu = 55 * sqrt(80000 / (1.5 * 4e8)) ~= 0.635 -> moderate diffraction
    // X-band (lambda = 0.03 m): nu ~= 4.49 > 2.5 -> hard shadow (0)
    expect(RADAR_BAND_WAVELENGTH_M.vhf).toBeGreaterThan(RADAR_BAND_WAVELENGTH_M.x);
    const vhfFactor = computeKnifeEdgeRangeFactor(55, 20_000, 20_000, 'vhf');
    const sFactor = computeKnifeEdgeRangeFactor(55, 20_000, 20_000, 's');
    const cFactor = computeKnifeEdgeRangeFactor(55, 20_000, 20_000, 'c');
    const xFactor = computeKnifeEdgeRangeFactor(55, 20_000, 20_000, 'x');

    expect(vhfFactor).toBeGreaterThan(0.25);
    expect(vhfFactor).toBeLessThan(0.95);
    expect(vhfFactor).toBeGreaterThan(sFactor);
    expect(sFactor).toBeGreaterThanOrEqual(cFactor);
    expect(xFactor).toBe(0);
  });

  it('extends VHF polar viewshed behind a grazing ridge compared to X-band', () => {
    const center: GeoPoint = { lat: 27.4, lng: 95.1 };
    // Gentle ridge at 15 km from the radar (250 m crest)
    const ridgeTerrain: ElevationSampler = (pt) => {
      const distKm = haversineDistanceMeters(center, pt) / 1000;
      return distKm >= 14.5 && distKm <= 15.5 ? 250 : 0;
    };

    const vhfRadar = createRadarFromPreset('ewr_vhf', center, 'ewr-diff', {
      refRangeKm: 120,
      maxInstrumentalRangeKm: 120,
      mountHeightMeters: 15,
    });
    const xRadar = createRadarFromPreset('patriot_pac3', center, 'x-diff', {
      radarBand: 'x',
      sectorEnabled: false,
      sectorWidthDeg: 360,
      refRangeKm: 120,
      maxInstrumentalRangeKm: 120,
      mountHeightMeters: 15,
    });

    const target = makeTarget(380, 1.0);
    const vhfView = computeRadarPolarViewshed(vhfRadar, target, ridgeTerrain, {
      numRays: 36,
      numSteps: 120,
    });
    const xView = computeRadarPolarViewshed(xRadar, target, ridgeTerrain, {
      numRays: 36,
      numSteps: 120,
    });

    expect(vhfView).not.toBeNull();
    expect(xView).not.toBeNull();
    if (!vhfView || !xView) return;

    // Count visible steps beyond the ridge (step index > 16 -> > 16 km)
    let vhfBeyond = 0;
    let xBeyond = 0;
    for (let r = 0; r < vhfView.numRays; r++) {
      for (let s = 17; s < vhfView.numSteps; s++) {
        if ((vhfView.visibility[r * vhfView.numSteps + s] ?? 0) > 0) vhfBeyond++;
        if ((xView.visibility[r * xView.numSteps + s] ?? 0) > 0) xBeyond++;
      }
    }
    expect(vhfBeyond).toBeGreaterThan(xBeyond);
  });
});

describe('Standoff EW Jammer (SOJ), Burn-Through & Self-Protection Jamming (SPJ)', () => {
  it('computes strictly monotonic S/J burn-through factors by power, range, lobe, and band ECCM', () => {
    const fLowP = computeJammingRangeFactor(50, 120, 'c', 'mainlobe');
    const fMedP = computeJammingRangeFactor(100, 120, 'c', 'mainlobe');
    const fHighP = computeJammingRangeFactor(200, 120, 'c', 'mainlobe');

    expect(fLowP).toBeGreaterThan(fMedP);
    expect(fMedP).toBeGreaterThan(fHighP);
    expect(fHighP).toBeGreaterThanOrEqual(MAINLOBE_MIN_FACTOR);
    expect(fLowP).toBeLessThanOrEqual(MAINLOBE_MAX_FACTOR);

    const fNear = computeJammingRangeFactor(100, 60, 'c', 'mainlobe');
    const fFar = computeJammingRangeFactor(100, 240, 'c', 'mainlobe');
    expect(fFar).toBeGreaterThan(fNear);

    const side = computeJammingRangeFactor(100, 120, 'c', 'sidelobe');
    expect(side).toBeGreaterThanOrEqual(SIDELOBE_MIN_FACTOR);
    expect(side).toBeLessThanOrEqual(SIDELOBE_MAX_FACTOR);
    expect(side).toBeGreaterThan(fMedP);

    // Band ECCM: X degraded most, then C, then S, then VHF
    const fX = computeJammingRangeFactor(100, 120, 'x', 'mainlobe');
    const fC = computeJammingRangeFactor(100, 120, 'c', 'mainlobe');
    const fS = computeJammingRangeFactor(100, 120, 's', 'mainlobe');
    const fVhf = computeJammingRangeFactor(100, 120, 'vhf', 'mainlobe');
    expect(fX).toBeLessThan(fC);
    expect(fC).toBeLessThan(fS);
    expect(fS).toBeLessThan(fVhf);
  });

  it('shields valley radars behind mountain ridges from distant standoff jammers', () => {
    const radarPos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const jammerPos = destinationPoint(radarPos, 0, 130_000); // 130 km north
    const jammer: StandoffJammer = {
      enabled: true,
      position: jammerPos,
      altitudeMsl: 10_500,
      jamPowerKw: 150,
      azimuthDeg: initialBearingDeg(jammerPos, radarPos),
      beamWidthDeg: 35,
    };
    const radar = createRadarFromPreset('barak_8', radarPos, 'b8-valley');

    // Open flat terrain -> unshielded, jamming active
    const openProfile = evaluateJammerOnRadar(radar, 10, jammer, FLAT_TERRAIN);
    expect(openProfile.active).toBe(true);
    expect(openProfile.shieldedByTerrain).toBe(false);
    expect(jammerRangeFactorForAzimuth(openProfile, 0)).toBeCloseTo(openProfile.mainlobeFactor, 6);
    expect(jammerRangeFactorForAzimuth(openProfile, 90)).toBeCloseTo(openProfile.sidelobeFactor, 6);

    // Tall 7,000 m Himalayan ridge 30 km north of the radar blocks the 10.5 km MSL jammer
    const mountainWall: ElevationSampler = (pt) => {
      const distNorthKm = haversineDistanceMeters(radarPos, pt) / 1000;
      return distNorthKm >= 20 && distNorthKm <= 40 ? 7000 : 0;
    };
    expect(hasJammerToRadarLos(jammer, radarPos, 10, mountainWall)).toBe(false);
    const shieldedProfile = evaluateJammerOnRadar(radar, 10, jammer, mountainWall);
    expect(shieldedProfile.active).toBe(false);
    expect(shieldedProfile.shieldedByTerrain).toBe(true);
    expect(jammerRangeFactorForAzimuth(shieldedProfile, 0)).toBe(1.0);
  });

  it('carves a mainlobe ±12° strobe notch in polar viewsheds and applies SPJ only to manned aircraft', () => {
    const radarPos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const jammerPos = destinationPoint(radarPos, 90, 120_000); // due east
    const jammer: StandoffJammer = {
      enabled: true,
      position: jammerPos,
      altitudeMsl: 10_500,
      jamPowerKw: 180,
      azimuthDeg: initialBearingDeg(jammerPos, radarPos),
      beamWidthDeg: 40,
    };
    const radar = createRadarFromPreset('barak_8', radarPos, 'b8-notch', {
      refRangeKm: 100,
      maxInstrumentalRangeKm: 100,
    });
    const target = makeTarget(4000, 1.0);

    const jammedView = computeRadarPolarViewshed(radar, target, FLAT_TERRAIN, {
      numRays: 72, // 5° per ray -> ray 18 is 90° (mainlobe), ray 54 is 270° (sidelobe)
      numSteps: 100,
      standoffJammer: jammer,
    });

    expect(jammedView).not.toBeNull();
    if (!jammedView) return;

    const countRay = (rayIdx: number): number => {
      let c = 0;
      for (let s = 0; s < jammedView.numSteps; s++) {
        if ((jammedView.visibility[rayIdx * jammedView.numSteps + s] ?? 0) > 0) c++;
      }
      return c;
    };

    const mainlobeVisibleSteps = countRay(18); // looking east toward jammer
    const sidelobeVisibleSteps = countRay(54); // looking west away from jammer
    expect(mainlobeVisibleSteps).toBeLessThan(sidelobeVisibleSteps);
    expect(mainlobeVisibleSteps).toBeGreaterThan(20); // still burns through inside 32–58%

    // SPJ applies to manned fighter (~20% loss on X/C/S) and leaves expendable cruise missile untouched
    expect(computeSpjRangeFactor(THREAT_PRESETS.fighter_4_5, 'x', true)).toBe(BAND_SPJ_RANGE_FACTOR.x);
    expect(computeSpjRangeFactor(THREAT_PRESETS.stealth_jet, 'c', true)).toBe(BAND_SPJ_RANGE_FACTOR.c);
    expect(computeSpjRangeFactor(THREAT_PRESETS.fighter_4_5, 'vhf', true)).toBe(1.0);
    expect(computeSpjRangeFactor(THREAT_PRESETS.cruise_missile, 'x', true)).toBe(1.0);
    expect(computeSpjRangeFactor(THREAT_PRESETS.supersonic_cruise, 'c', true)).toBe(1.0);
    expect(computeSpjRangeFactor(THREAT_PRESETS.fighter_4_5, 'x', false)).toBe(1.0);
  });
});

describe('Skynet-style EMCON Ambush & TOT-Synchronized SEAD ARM Escort Waves', () => {
  it('holds RF silence outside 65% engagement range in deterministic EMCON Ambush when IACCS + EWR track the threat', () => {
    const basePos: GeoPoint = { lat: 27.46, lng: 95.12 };
    // 100 km route against Barak-8 (70 km engagement -> 65% ambush pop-up at 45.5 km)
    const startPos = destinationPoint(basePos, 0, 100_000);
    const waypoints: readonly GeoPoint[] = [startPos, basePos];

    const ewr = createRadarFromPreset('ewr_vhf', basePos, 'ewr-1');
    const alwaysOnSam = createRadarFromPreset('barak_8', basePos, 'sam-on', {
      emconMode: 'always_on',
    });
    const ambushSam = createRadarFromPreset('barak_8', basePos, 'sam-ambush', {
      emconMode: 'ambush',
    });

    const threat = THREAT_PRESETS.fighter_4_5;
    const target = makeTarget(5000, threat.defaultRcsM2);

    const resOn = analyzeAttackPath(waypoints, [ewr, alwaysOnSam], target, threat, FLAT_TERRAIN, {
      networkedIaccs: true,
    });
    const resAmbush = analyzeAttackPath(waypoints, [ewr, ambushSam], target, threat, FLAT_TERRAIN, {
      networkedIaccs: true,
    });

    expect(resOn).not.toBeNull();
    expect(resAmbush).not.toBeNull();
    if (!resOn || !resAmbush) return;

    const launchOn = resOn.interceptorFlights[0];
    const launchAmbush = resAmbush.interceptorFlights[0];
    expect(launchOn).toBeDefined();
    expect(launchAmbush).toBeDefined();
    if (!launchOn || !launchAmbush) return;

    // Ambush battery waits until <= 65% of 70 km (~45.5 km) + 3s warm-up (~70s later at 1,100 km/h)
    expect(launchAmbush.launchTimeSec).toBeGreaterThan(launchOn.launchTimeSec + 45);
  });

  it('suppresses always-on SAMs with SEAD ARMs, adds ARM cost to offense ledger, and rewards EMCON Ambush Blink', () => {
    const basePos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const startPos = destinationPoint(basePos, 0, 140_000);
    const waypoints: readonly GeoPoint[] = [startPos, basePos];

    const ewr = createRadarFromPreset('ewr_vhf', basePos, 'ewr-1');
    const samOn = createRadarFromPreset('barak_8', basePos, 'b8-on', {
      emconMode: 'always_on',
    });
    const samAmbush = createRadarFromPreset('barak_8', basePos, 'b8-ambush', {
      emconMode: 'ambush',
    });

    // Use expendable Cruise Missile so offense ledger strictly reflects weapons expended + SEAD ARMs
    const threat = THREAT_PRESETS.cruise_missile;
    const target = makeTarget(1500, threat.defaultRcsM2);

    const noSead = runMonteCarloSimulation(
      waypoints,
      [ewr, samOn],
      target,
      threat,
      null,
      makeSimConfig({ seadArmCount: 0, raidSize: 4 }),
      FLAT_TERRAIN,
    );
    const withSeadAlwaysOn = runMonteCarloSimulation(
      waypoints,
      [ewr, samOn],
      target,
      threat,
      null,
      makeSimConfig({ seadArmCount: 4, raidSize: 4 }),
      FLAT_TERRAIN,
    );
    const withSeadAmbush = runMonteCarloSimulation(
      waypoints,
      [ewr, samAmbush],
      target,
      threat,
      null,
      makeSimConfig({ seadArmCount: 4, raidSize: 4 }),
      FLAT_TERRAIN,
    );

    expect(noSead).not.toBeNull();
    expect(withSeadAlwaysOn).not.toBeNull();
    expect(withSeadAmbush).not.toBeNull();
    if (!noSead || !withSeadAlwaysOn || !withSeadAmbush) return;

    expect(noSead.radarsSuppressedMean ?? 0).toBe(0);
    expect(withSeadAlwaysOn.radarsSuppressedMean ?? 0).toBeGreaterThan(0.25);

    // Offense cost ledger must include exact seadArmCount * $1,200k
    const expectedArmCostK = 4 * THREAT_PRESETS.sead_arm.unitCostUsdK;
    expect(withSeadAlwaysOn.meanOffenseCostUsdK - noSead.meanOffenseCostUsdK).toBeCloseTo(
      expectedArmCostK,
      1,
    );

    // EMCON Ambush stays dark until close-in / blinks on ARM threat -> dramatically fewer radars destroyed
    expect(withSeadAmbush.radarsSuppressedMean ?? 0).toBeLessThan(
      (withSeadAlwaysOn.radarsSuppressedMean ?? 0) * 0.75,
    );
  });

  it('reports EW burn-through degradation in Monte Carlo when SOJ is active', () => {
    const basePos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const startPos = destinationPoint(basePos, 0, 140_000);
    const jammerPos = destinationPoint(basePos, 0, 110_000);
    const waypoints: readonly GeoPoint[] = [startPos, basePos];

    const sam = createRadarFromPreset('barak_8', basePos, 'b8-ew');
    const threat = THREAT_PRESETS.fighter_4_5;
    const target = makeTarget(5000, threat.defaultRcsM2);
    const jammer: StandoffJammer = {
      enabled: true,
      position: jammerPos,
      altitudeMsl: 10_500,
      jamPowerKw: 180,
      azimuthDeg: initialBearingDeg(jammerPos, basePos),
      beamWidthDeg: 35,
    };

    const res = runMonteCarloSimulation(
      waypoints,
      [sam],
      target,
      threat,
      null,
      makeSimConfig({ trials: 100, raidSize: 2 }),
      FLAT_TERRAIN,
      { standoffJammer: jammer, selfProtectionJamming: true },
    );

    expect(res).not.toBeNull();
    if (!res) return;
    expect(res.ewBurnThroughDegradationPct ?? 0).toBeGreaterThan(25);
  });
});

describe('URL #s= EW/EMCON/SEAD round-trip & Worker Jammer Tile Prefetching', () => {
  it('round-trips ew, sp, em, and sa fields while remaining backward-compatible with legacy links', () => {
    const basePos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const sam = createRadarFromPreset('barak_8', basePos, 'b8-url', { emconMode: 'ambush' });
    const ewr = createRadarFromPreset('ewr_vhf', destinationPoint(basePos, 180, 12_000), 'ewr-url');
    const jammer: StandoffJammer = {
      enabled: true,
      position: destinationPoint(basePos, 0, 130_000),
      altitudeMsl: 10_500,
      jamPowerKw: 175,
      azimuthDeg: 180,
      beamWidthDeg: 35,
    };

    const hash = encodeScenarioToHash({
      hotspotId: 'ladakh',
      camera: { center: basePos, zoom: 7.2, pitch: 0, bearing: 0, is3D: false },
      radars: [sam, ewr],
      target: makeTarget(3000, 0.5),
      threatId: 'sead_arm',
      waypoints: [destinationPoint(basePos, 0, 120_000), basePos],
      showBrochure: true,
      atmosphere: 'monsoon_rain',
      standoffJammer: jammer,
      selfProtectionJamming: true,
      seadArmCount: 4,
    });

    const decoded = decodeScenarioFromHash(hash);
    expect(decoded.kind).toBe('ok');
    if (decoded.kind !== 'ok') return;

    expect(decoded.scenario.threatId).toBe('sead_arm');
    expect(decoded.scenario.atmosphere).toBe('monsoon_rain');
    expect(decoded.scenario.selfProtectionJamming).toBe(true);
    expect(decoded.scenario.seadArmCount).toBe(4);
    expect(decoded.scenario.standoffJammer?.enabled).toBe(true);
    expect(decoded.scenario.standoffJammer?.jamPowerKw).toBe(175);
    expect(decoded.scenario.radars[0]?.emconMode).toBe('ambush');
    expect(decoded.scenario.radars[1]?.emconMode).toBe('always_on');

    // Legacy hash without EW/SEAD fields decodes cleanly with safe defaults
    const legacyHash = encodeScenarioToHash({
      hotspotId: 'ladakh',
      camera: { center: basePos, zoom: 7.0, pitch: 0, bearing: 0, is3D: false },
      radars: [createRadarFromPreset('s400', basePos, 's400-leg')],
      target: makeTarget(300, 1.0),
      threatId: 'cruise_missile',
      waypoints: [],
      showBrochure: true,
    });
    const legacyDecoded = decodeScenarioFromHash(legacyHash);
    expect(legacyDecoded.kind).toBe('ok');
    if (legacyDecoded.kind !== 'ok') return;
    expect(legacyDecoded.scenario.standoffJammer).toBeNull();
    expect(legacyDecoded.scenario.selfProtectionJamming).toBe(false);
    expect(legacyDecoded.scenario.seadArmCount).toBe(0);
    expect(legacyDecoded.scenario.radars[0]?.emconMode).toBe('always_on');
  });

  it('prefetches DEM tiles along the SOJ-to-radar corridor and invalidates polar cache on EW toggle', async () => {
    const fetchedKeys = new Set<string>();
    const fakeLoader: TileLoader = async (z, x, y) => {
      fetchedKeys.add(`${z}/${x}/${y}`);
      return new Float32Array(TERRARIUM_TILE_SIZE * TERRARIUM_TILE_SIZE);
    };

    const posted: WorkerResponse[] = [];
    const cache = new TerrariumTileCache(fakeLoader, { maxConcurrency: 8 });
    const engine = new ViewshedWorkerEngine(cache, (msg) => {
      posted.push(msg);
    });

    const radarPos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const jammerPos = destinationPoint(radarPos, 0, 260_000); // far north of radar's 60 km viewshed
    const radar = createRadarFromPreset('qrsam', radarPos, 'qrsam-w', {
      refRangeKm: 60,
      maxInstrumentalRangeKm: 60,
    });
    const target = makeTarget(3000, 1.0);

    await engine.handleMessage({
      type: 'COMPUTE_VIEWSHED',
      requestId: 1,
      radars: [radar],
      target,
      quality: 'preview',
    });
    const baseTileCount = fetchedKeys.size;
    const baseRes = posted.find((m) => m.type === 'VIEWSHED_RESULT' && m.requestId === 1);
    expect(baseRes?.type).toBe('VIEWSHED_RESULT');

    const jammer: StandoffJammer = {
      enabled: true,
      position: jammerPos,
      altitudeMsl: 10_500,
      jamPowerKw: 150,
      azimuthDeg: initialBearingDeg(jammerPos, radarPos),
      beamWidthDeg: 35,
    };

    await engine.handleMessage({
      type: 'COMPUTE_VIEWSHED',
      requestId: 2,
      radars: [radar],
      target,
      quality: 'preview',
      standoffJammer: jammer,
    });
    const jammedRes = posted.find((m) => m.type === 'VIEWSHED_RESULT' && m.requestId === 2);
    expect(jammedRes?.type).toBe('VIEWSHED_RESULT');

    if (baseRes?.type === 'VIEWSHED_RESULT' && jammedRes?.type === 'VIEWSHED_RESULT') {
      // Jammer ray prefetch fetched additional tiles north of the radar's 60 km radius
      expect(fetchedKeys.size).toBeGreaterThan(baseTileCount);
      // Polar cache invalidated -> jammed coverage area is strictly smaller than unjammed
      expect(jammedRes.stats.coverageAreaKm2).toBeLessThan(baseRes.stats.coverageAreaKm2);
    }
  });
});
