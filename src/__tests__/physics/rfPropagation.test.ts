import { describe, expect, it } from 'vitest';
import {
  createRadarFromPreset,
  DEFAULT_HOTSPOT,
  RADAR_PRESET_LIST,
  RADAR_PRESETS,
  THREAT_PRESET_LIST,
  THREAT_PRESETS,
} from '../../data';
import {
  analyzeAttackPath,
  collect1DRouteStripTiles,
  computeDopplerNotchFactor,
  computeDynamicPk,
  computeEffectiveRcsM2,
  computeRadarPolarViewshed,
  computeTargetAspectDeg,
  computeTerminalPk,
  createEnuOrigin,
  createHybridDemElevationSampler,
  type DemTileSource,
  destinationPoint,
  DOPPLER_NOTCH_MDV_MPS,
  effectiveStaticRadarRangeKm,
  enuToGeo,
  generateBrochureEnvelope,
  geoToEnu,
  geoToTileFractional,
  getAtmosphereParams,
  isWithinElevationCone,
  MARITIME_DUCTING_EARTH_RADIUS_M,
  MAX_ROUTE_Z11_TILES,
  resolveVhfResonanceForTarget,
  runMonteCarloSimulation,
  samplePolarViewshed,
  selectRouteStripZoom,
  theoreticalRadarBrochureAreaKm2,
  tileKey,
} from '../../physics';
import {
  createInitialScenarioState,
  createScenarioStateFromDecoded,
  DEFAULT_SIM_CONFIG,
  hasNearbyGroundSam,
  setAtmosphereInState,
} from '../../state/store';
import type { GeoPoint, TargetProfile, WorkerResponse } from '../../types';
import { decodeScenarioFromHash, encodeScenarioToHash } from '../../utils/urlState';
import { TerrariumTileCache } from '../../workers/tileCache';
import { ViewshedWorkerEngine } from '../../workers/viewshedEngine';

const ORIGIN: GeoPoint = { lat: 28.0, lng: 76.0 };

const STEALTH_TARGET: TargetProfile = {
  altitudeMeters: 10000,
  altitudeReference: 'msl',
  rcsM2: 0.005,
  rcsPresetId: 'stealth_jet',
};

const LOW_SEA_TARGET: TargetProfile = {
  altitudeMeters: 30,
  altitudeReference: 'agl',
  rcsM2: 0.1,
  rcsPresetId: 'cruise_missile',
};

describe('Milestone 10A.1 — Radar Bands, VHF EWR Preset & Overhead Cone of Silence', () => {
  it('tags all 35 radar, BMD, C-UAS & C2 presets with valid radarBand/maxElevationDeg and marks ewr_vhf sensor-only', () => {
    expect(RADAR_PRESET_LIST).toHaveLength(35);
    for (const preset of RADAR_PRESET_LIST) {
      expect(['vhf', 's', 'c', 'x']).toContain(preset.radarBand);
      expect(preset.maxElevationDeg).toBeGreaterThanOrEqual(70);
      expect(preset.maxElevationDeg).toBeLessThanOrEqual(90);
    }

    const ewr = RADAR_PRESETS.ewr_vhf;
    expect(ewr.category).toBe('ewr');
    expect(ewr.radarBand).toBe('vhf');
    expect(ewr.refRangeKm).toBe(360);
    expect(ewr.maxInstrumentalRangeKm).toBe(450);
    expect(ewr.engagementRangeKm).toBe(0);
    expect(ewr.missileSpeedMps).toBe(0);
    expect(ewr.defaultMountHeightMeters).toBe(18);
    expect(ewr.maxElevationDeg).toBe(75);
    expect(RADAR_PRESETS.awacs.maxElevationDeg).toBe(90);

    // EWR must never count as a ground SAM launcher
    const ewrSite = createRadarFromPreset('ewr_vhf', ORIGIN, 'ewr-1');
    expect(hasNearbyGroundSam([ewrSite], ORIGIN, 50)).toBe(false);

    for (const threat of THREAT_PRESET_LIST) {
      if (threat.flightProfile === 'ballistic' || threat.flightProfile === 'quasi_ballistic') {
        expect(threat.aspectRcs.nose).toBeGreaterThan(0);
        expect(threat.aspectRcs.nose).toBeLessThanOrEqual(1.0);
      } else {
        expect(threat.aspectRcs.nose).toBe(1.0);
      }
      expect(threat.aspectRcs.beam).toBeGreaterThan(1.0);
      expect(threat.aspectRcs.tail).toBeGreaterThan(1.0);
      expect(threat.vhfResonanceMultiplier).toBeGreaterThanOrEqual(1.2);
    }
  });

  it('enforces overhead cone of silence for ground radars while AWACS (90°) has no blind hole', () => {
    // 10 km MSL target at 1.5 km horizontal distance from 10 m radar -> elevation ~81.5° > 75° cone!
    expect(isWithinElevationCone(10_000, 10, 1_500, 75)).toBe(false);
    expect(isWithinElevationCone(10_000, 10, 1_500, 90)).toBe(true);
    // At 5 km horizontal distance -> elevation ~63.4° <= 75° -> visible!
    expect(isWithinElevationCone(10_000, 10, 5_000, 75)).toBe(true);

    const groundSam = createRadarFromPreset('s400', ORIGIN, 's400-cone', {
      maxElevationDeg: 75,
      refRangeKm: 120,
      maxInstrumentalRangeKm: 120,
    });
    const awacs = createRadarFromPreset('awacs', ORIGIN, 'awacs-cone', {
      mountHeightMeters: 9000,
    });

    const highTarget: TargetProfile = {
      altitudeMeters: 12_000,
      altitudeReference: 'msl',
      rcsM2: 1.0,
      rcsPresetId: 'reference_1m2',
    };

    const groundPolar = computeRadarPolarViewshed(groundSam, highTarget, () => 0, {
      numRays: 72,
      numSteps: 120,
    })!;
    const awacsPolar = computeRadarPolarViewshed(awacs, highTarget, () => 0, {
      numRays: 72,
      numSteps: 120,
    })!;

    // 1.5 km from ORIGIN at 12,000 m MSL -> elevation ~82.8° -> inside S-400 cone of silence, visible to AWACS
    const overheadPt = destinationPoint(ORIGIN, 90, 1_500);
    const outerPt = destinationPoint(ORIGIN, 90, 20_000);
    expect(samplePolarViewshed(groundPolar, overheadPt)).toBe(0);
    expect(samplePolarViewshed(groundPolar, outerPt)).toBe(1);
    expect(samplePolarViewshed(awacsPolar, overheadPt)).toBe(1);
  });
});

describe('Milestone 10A.1 — 3-Zone Aspect-Dependent RCS & VHF Stealth Resonance', () => {
  it('interpolates aspect RCS smoothly across 0°/45°/90°/135°/180° and applies 25x VHF resonance on stealth_jet', () => {
    const stealth = THREAT_PRESETS.stealth_jet;
    const base = stealth.defaultRcsM2; // 0.005 m²

    const rcs0 = computeEffectiveRcsM2(base, stealth, 'x', 0);
    const rcs45 = computeEffectiveRcsM2(base, stealth, 'x', 45);
    const rcs90 = computeEffectiveRcsM2(base, stealth, 'x', 90);
    const rcs135 = computeEffectiveRcsM2(base, stealth, 'x', 135);
    const rcs180 = computeEffectiveRcsM2(base, stealth, 'x', 180);

    expect(rcs0).toBeCloseTo(base * 1.0, 6);
    expect(rcs45).toBeCloseTo(base * 10.5, 6); // 0.5 * 1 + 0.5 * 20
    expect(rcs90).toBeCloseTo(base * 20.0, 6);
    expect(rcs135).toBeCloseTo(base * 14.0, 6); // 0.5 * 8 + 0.5 * 20
    expect(rcs180).toBeCloseTo(base * 8.0, 6);

    // VHF resonance (25x on stealth jet)
    const vhfNose = computeEffectiveRcsM2(base, stealth, 'vhf', 0);
    expect(vhfNose).toBeCloseTo(base * 25, 6);

    // Geodesic aspect angle check
    const targetPt = destinationPoint(ORIGIN, 90, 40_000);
    expect(computeTargetAspectDeg(targetPt, 270, ORIGIN)).toBeLessThan(1); // Flying west directly toward radar -> 0° nose
    expect(computeTargetAspectDeg(targetPt, 0, ORIGIN)).toBeCloseTo(90, 0); // Flying north past radar -> 90° beam
    expect(computeTargetAspectDeg(targetPt, 90, ORIGIN)).toBeGreaterThan(179); // Flying east away -> 180° tail
  });

  it('detects flanking stealth jets farther than nose-on and lets VHF EWR cue X-band SAM under IACCS', () => {
    // Akash-NG (X-band, 75 km ref): at 0.005 m² nose-on, range = 75 * (0.005)^0.25 = 19.9 km;
    // at 90° beam (20x -> 0.1 m²), range = 75 * (0.1)^0.25 = 42.2 km!
    const akash = createRadarFromPreset('akash_ng', ORIGIN, 'akash-x');
    const ewr = createRadarFromPreset('ewr_vhf', ORIGIN, 'ewr-vhf-1');

    // Nose-on route from 45 km east to 25 km east (always outside Akash 19.9 km nose range!)
    const noseStart = destinationPoint(ORIGIN, 90, 45_000);
    const noseEnd = destinationPoint(ORIGIN, 90, 25_000);

    const noseRes = analyzeAttackPath(
      [noseStart, noseEnd],
      [akash],
      STEALTH_TARGET,
      THREAT_PRESETS.stealth_jet,
      () => 100,
      { sampleCount: 60 },
    )!;
    expect(noseRes.samples.every((s) => s.state === 'undetected')).toBe(true);

    // Beam/flanking route passing 32 km east (north-south) -> beam aspect (~90°) breaks stealth!
    const beamMid = destinationPoint(ORIGIN, 90, 32_000);
    const beamStart = destinationPoint(beamMid, 180, 12_000);
    const beamEnd = destinationPoint(beamMid, 0, 12_000);
    const beamRes = analyzeAttackPath(
      [beamStart, beamEnd],
      [akash],
      STEALTH_TARGET,
      THREAT_PRESETS.stealth_jet,
      () => 100,
      { sampleCount: 60 },
    )!;
    expect(beamRes.samples.some((s) => s.state === 'locked')).toBe(true);

    // Autonomous VHF EWR + Akash-NG on nose-on 45->25 km route: EWR detects (never locks!), Akash cannot see
    const ewrAuto = analyzeAttackPath(
      [noseStart, noseEnd],
      [akash, ewr],
      STEALTH_TARGET,
      THREAT_PRESETS.stealth_jet,
      () => 100,
      { sampleCount: 60, networkedIaccs: false },
    )!;
    expect(ewrAuto.samples.every((s) => s.state === 'detected')).toBe(true);
    expect(ewrAuto.samples.some((s) => s.state === 'locked')).toBe(false);

    // Networked IACCS ON: VHF EWR cues Akash-NG inside its 75 km kinematic envelope -> LOCKED & INTERCEPTED!
    const ewrIaccs = analyzeAttackPath(
      [noseStart, noseEnd],
      [akash, ewr],
      STEALTH_TARGET,
      THREAT_PRESETS.stealth_jet,
      () => 100,
      { sampleCount: 80, networkedIaccs: true },
    )!;
    expect(ewrIaccs.samples.some((s) => s.state === 'locked')).toBe(true);
    expect(ewrIaccs.verdict.engagedViaDatalink).toBe(true);
    expect(ewrIaccs.verdict.cueingSensorLabel).toBe('VHF EWR');
  });
});

describe('Milestone 10A.1 — Pulse-Doppler Ground Clutter Notching (25 m/s MDV)', () => {
  it('applies smooth 0.30..1.0 notch over land <1500m AGL below 25 m/s MDV, skipping VHF, high-alt, water & head-on drones', () => {
    expect(DOPPLER_NOTCH_MDV_MPS).toBe(25);

    // Deep pure 90° beam notch low over land -> 0.30
    expect(computeDopplerNotchFactor('x', 200, 300, 250, 90)).toBeCloseTo(0.3, 4);
    expect(computeDopplerNotchFactor('s', 200, 300, 250, 90)).toBeCloseTo(0.3, 4);

    // Slow OWA drone (185 km/h = 51.4 m/s) head-on -> vRadial = 51.4 >= 25 -> NOT falsely notched!
    expect(computeDopplerNotchFactor('x', 120, 300, 51.4, 0)).toBe(1.0);
    expect(computeDopplerNotchFactor('x', 120, 300, 51.4, 30)).toBe(1.0);

    // Skipped for VHF EWR, high altitude (>= 1500 m AGL), and over water (<= 5 m MSL)
    expect(computeDopplerNotchFactor('vhf', 200, 300, 250, 90)).toBe(1.0);
    expect(computeDopplerNotchFactor('x', 1600, 300, 250, 90)).toBe(1.0);
    expect(computeDopplerNotchFactor('x', 200, 0, 250, 90)).toBe(1.0);
  });

  it('degrades organic Doppler tracking on a sustained overland beam-notching route while VHF EWR under IACCS holds track', () => {
    const sam = createRadarFromPreset('barak_8', ORIGIN, 'barak-notch', {
      refRangeKm: 120,
      engagementRangeKm: 85,
    });
    const ewr = createRadarFromPreset('ewr_vhf', ORIGIN, 'ewr-notch');

    // Constant-radius 20 km circular arc (bearings 65° -> 125° in 5° steps = ~21 km = ~85 s):
    // authentic combat "beam-notching" maneuver keeping aspect ~90° (vRadial < 15 m/s) throughout!
    const notchArc: GeoPoint[] = [];
    for (let deg = 65; deg <= 125; deg += 5) {
      notchArc.push(destinationPoint(ORIGIN, deg, 20_000));
    }
    const lowLandTarget: TargetProfile = {
      altitudeMeters: 200,
      altitudeReference: 'agl',
      rcsM2: 1.0,
      rcsPresetId: 'reference_1m2',
    };

    const organicNotch = analyzeAttackPath(
      notchArc,
      [sam],
      lowLandTarget,
      THREAT_PRESETS.cruise_missile,
      () => 250, // overland (> 5 m)
      { sampleCount: 120, networkedIaccs: false },
    )!;
    expect(organicNotch.samples.some((s) => s.inDopplerNotch === true)).toBe(true);
    // Deep sustained organic notch drops scan hits -> fails to achieve clean intercept
    expect(organicNotch.verdict.level).not.toBe('intercepted');

    // Monte Carlo: overland beam-notching degrades kill rate vs identical over-water arc (no ground clutter)
    const overLandMc = runMonteCarloSimulation(
      notchArc,
      [sam],
      lowLandTarget,
      THREAT_PRESETS.cruise_missile,
      null,
      { ...DEFAULT_SIM_CONFIG, trials: 100, doctrine: '1_shot', enforceKeepOut: false, keepOutMode: 'off' },
      () => 250,
    )!;
    const overWaterMc = runMonteCarloSimulation(
      notchArc,
      [sam],
      lowLandTarget,
      THREAT_PRESETS.cruise_missile,
      null,
      { ...DEFAULT_SIM_CONFIG, trials: 100, doctrine: '1_shot', enforceKeepOut: false, keepOutMode: 'off' },
      () => 0,
    )!;
    expect(overWaterMc.totalKills).toBeGreaterThan(50);
    expect(overLandMc.totalKills).toBeLessThan(overWaterMc.totalKills);

    // Adding VHF EWR under IACCS eliminates the Doppler notch drop and achieves intercept!
    const withVhfIaccs = analyzeAttackPath(
      notchArc,
      [sam, ewr],
      lowLandTarget,
      THREAT_PRESETS.cruise_missile,
      () => 250,
      { sampleCount: 120, networkedIaccs: true },
    )!;
    expect(withVhfIaccs.samples.every((s) => s.inDopplerNotch === false)).toBe(true);
    expect(withVhfIaccs.verdict.level).toBe('intercepted');
  });
});

describe('Milestone 10A.1 — Atmospheric Propagation, Viewshed/Brochure Parity & URL Round-Trip', () => {
  it('extends low-altitude RF horizon under maritime_ducting (k=2.0) without altering physical ENU kinematics', () => {
    expect(getAtmosphereParams('maritime_ducting').effectiveEarthRadiusM).toBe(
      MARITIME_DUCTING_EARTH_RADIUS_M,
    );

    // Physical ENU transform must remain fixed to standard Earth geometry
    const enuOrigin = createEnuOrigin(ORIGIN);
    const farPt = destinationPoint(ORIGIN, 90, 50_000);
    const enu = geoToEnu(enuOrigin, farPt, 500);
    expect(enuToGeo(enuOrigin, enu).altitudeMsl).toBeCloseTo(500, 1);

    // Sea-skimming target at 30 m AGL vs 8 m coastal radar:
    // Standard 4/3 horizon = sqrt(2*8495000*8) + sqrt(2*8495000*30) = 11.7 + 22.6 = 34.3 km
    // Maritime ducting k=2.0 horizon = sqrt(2*12742000*8) + sqrt(2*12742000*30) = 14.3 + 27.6 = 41.9 km!
    const coastalSam = createRadarFromPreset('barak_8', ORIGIN, 'coastal-sam');
    const probe38km = destinationPoint(ORIGIN, 90, 38_000);

    const stdPolar = computeRadarPolarViewshed(coastalSam, LOW_SEA_TARGET, () => 0, {
      numRays: 72,
      numSteps: 160,
      atmosphere: 'standard',
    })!;
    const ductPolar = computeRadarPolarViewshed(coastalSam, LOW_SEA_TARGET, () => 0, {
      numRays: 72,
      numSteps: 160,
      atmosphere: 'maritime_ducting',
    })!;

    expect(samplePolarViewshed(stdPolar, probe38km)).toBe(0);
    expect(samplePolarViewshed(ductPolar, probe38km)).toBe(1);
  });

  it('attenuates X > C > S in monsoon_rain while keeping VHF untouched and aligning viewshed/brochure envelopes', () => {
    const xSam = createRadarFromPreset('akash_ng', ORIGIN, 'x-sam');
    const cSam = createRadarFromPreset('patriot_pac3', ORIGIN, 'c-sam');
    const sSam = createRadarFromPreset('s400', ORIGIN, 's-sam');
    const vhfEwr = createRadarFromPreset('ewr_vhf', ORIGIN, 'vhf-ewr');

    const refTarget: TargetProfile = {
      altitudeMeters: 500,
      altitudeReference: 'agl',
      rcsM2: 1.0,
      rcsPresetId: 'reference_1m2',
    };

    const xStd = effectiveStaticRadarRangeKm(xSam, refTarget, 'standard');
    const xRain = effectiveStaticRadarRangeKm(xSam, refTarget, 'monsoon_rain');
    const cStd = effectiveStaticRadarRangeKm(cSam, refTarget, 'standard');
    const cRain = effectiveStaticRadarRangeKm(cSam, refTarget, 'monsoon_rain');
    const sStd = effectiveStaticRadarRangeKm(sSam, refTarget, 'standard');
    const sRain = effectiveStaticRadarRangeKm(sSam, refTarget, 'monsoon_rain');
    const vStd = effectiveStaticRadarRangeKm(vhfEwr, STEALTH_TARGET, 'standard', THREAT_PRESETS.stealth_jet);
    const vRain = effectiveStaticRadarRangeKm(vhfEwr, STEALTH_TARGET, 'monsoon_rain', THREAT_PRESETS.stealth_jet);

    expect(xRain / xStd).toBeCloseTo(0.78, 3);
    expect(cRain / cStd).toBeCloseTo(0.9, 3);
    expect(sRain / sStd).toBeCloseTo(0.97, 3);
    expect(vRain).toBeCloseTo(vStd, 4);
    expect(resolveVhfResonanceForTarget(STEALTH_TARGET, THREAT_PRESETS.stealth_jet)).toBe(25);

    // Viewshed & Brochure envelope parity under monsoon_rain + VHF stealth resonance
    const rainBrochure = generateBrochureEnvelope(xSam, refTarget.rcsM2, 64, {
      target: refTarget,
      atmosphere: 'monsoon_rain',
    });
    const rainPolar = computeRadarPolarViewshed(xSam, refTarget, () => 0, {
      numRays: 36,
      numSteps: 40,
      atmosphere: 'monsoon_rain',
    })!;
    expect(rainBrochure.effectiveRangeKm).toBeCloseTo(rainPolar.effectiveRangeKm, 3);
    const rainArea = theoreticalRadarBrochureAreaKm2(xSam, refTarget.rcsM2, {
      target: refTarget,
      atmosphere: 'monsoon_rain',
    });
    expect(rainArea).toBeCloseTo(Math.PI * rainPolar.effectiveRangeKm ** 2, 1);

    // Terminal Pk rain penalty (0.93x for X/C-band, 1.0x for S-band)
    const xPkStd = computeTerminalPk(xSam, 750, 500, 900, false, 1.5, -1, 'standard');
    const xPkRain = computeTerminalPk(xSam, 750, 500, 900, false, 1.5, -1, 'monsoon_rain');
    const sPkStd = computeTerminalPk(sSam, 950, 500, 900, false, 1.5, -1, 'standard');
    const sPkRain = computeTerminalPk(sSam, 950, 500, 900, false, 1.5, -1, 'monsoon_rain');
    expect(xPkRain / xPkStd).toBeCloseTo(0.93, 2);
    expect(sPkRain).toBeCloseTo(sPkStd, 4);
    expect(computeDynamicPk(0.8, 0.5, 500, 250, false, 1.5, -1, 'x', 'monsoon_rain')).toBeCloseTo(
      0.8 * 0.93,
      3,
    );
  });

  it('round-trips atmosphere in #s= URLs, defaults legacy links to standard, and invalidates stale results', () => {
    const initial = createInitialScenarioState(DEFAULT_HOTSPOT);
    const ducted = setAtmosphereInState(initial, 'maritime_ducting');
    expect(ducted.atmosphere).toBe('maritime_ducting');

    const hash = encodeScenarioToHash({
      hotspotId: ducted.hotspot.id,
      camera: {
        center: { lat: 34.02, lng: 78.35 },
        zoom: 7.4,
        pitch: 0,
        bearing: 0,
        is3D: false,
      },
      showBrochure: true,
      networkedIaccs: false,
      atmosphere: 'monsoon_rain',
      target: ducted.target,
      radars: ducted.radars,
      threatId: ducted.threatId,
      waypoints: ducted.waypoints,
    });
    const decoded = decodeScenarioFromHash(hash);
    expect(decoded.kind).toBe('ok');
    if (decoded.kind !== 'ok') return;
    expect(decoded.scenario.atmosphere).toBe('monsoon_rain');
    expect(createScenarioStateFromDecoded(decoded.scenario).atmosphere).toBe('monsoon_rain');

    // Legacy hash without atmosphere field decodes cleanly as 'standard'
    const stdHash = encodeScenarioToHash({
      hotspotId: initial.hotspot.id,
      camera: {
        center: { lat: 34.02, lng: 78.35 },
        zoom: 7.4,
        pitch: 0,
        bearing: 0,
        is3D: false,
      },
      showBrochure: true,
      target: initial.target,
      radars: initial.radars,
      threatId: initial.threatId,
      waypoints: initial.waypoints,
    });
    const decodedStd = decodeScenarioFromHash(stdHash);
    expect(decodedStd.kind).toBe('ok');
    if (decodedStd.kind === 'ok') {
      expect(decodedStd.scenario.atmosphere).toBe('standard');
    }
  });
});

describe('Milestone 10A.1 — Hybrid Dual-Zoom z11 Route DEM Sampler & Worker Integration', () => {
  it('samples z11 where cached and falls back seamlessly to base zoom outside z11 strip, capping at 36 tiles', () => {
    expect(MAX_ROUTE_Z11_TILES).toBe(36);

    const ptInside = ORIGIN;
    const ptOutside = destinationPoint(ORIGIN, 90, 90_000);
    const c11 = geoToTileFractional(ptInside, 11);
    const tile11Data = new Float32Array(256 * 256).fill(4321);
    const tile9Data = new Float32Array(256 * 256).fill(1111);

    const hiResMap = new Map<string, Float32Array>();
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        hiResMap.set(tileKey(11, c11.tileX + dx, c11.tileY + dy), tile11Data);
      }
    }

    const hiResSource: DemTileSource = {
      zoom: 11,
      getTile: (z, x, y) => hiResMap.get(tileKey(z, x, y)),
    };
    const fallbackSource: DemTileSource = {
      zoom: 9,
      getTile: () => tile9Data,
    };

    const hybrid = createHybridDemElevationSampler(hiResSource, fallbackSource);
    expect(hybrid(ptInside)).toBeCloseTo(4321, 1);
    expect(hybrid(ptOutside)).toBeCloseTo(1111, 1);

    // Short 80 km corridor fits well inside 36 z11 tiles -> selects z11
    const shortRoute: readonly GeoPoint[] = [ORIGIN, destinationPoint(ORIGIN, 90, 80_000)];
    const shortSpec = selectRouteStripZoom(shortRoute, 9);
    expect(shortSpec.zoom).toBe(11);
    expect(shortSpec.tiles.length).toBeGreaterThan(0);
    expect(shortSpec.tiles.length).toBeLessThanOrEqual(MAX_ROUTE_Z11_TILES);

    // Very long 800 km corridor exceeds 36 z11 tiles -> falls back gracefully below z11!
    const longRoute: readonly GeoPoint[] = [ORIGIN, destinationPoint(ORIGIN, 90, 800_000)];
    expect(collect1DRouteStripTiles(longRoute, 11).length).toBeGreaterThan(MAX_ROUTE_Z11_TILES);
    const longSpec = selectRouteStripZoom(longRoute, 8);
    expect(longSpec.zoom).toBeLessThan(11);
  });

  it('stamps routeDemZoom=11 in ViewshedWorkerEngine ANALYZE_PATH and invalidates polar cache on atmosphere change', async () => {
    const cache = new TerrariumTileCache(
      async () => new Float32Array(256 * 256).fill(150),
      { maxEntries: 128 },
    );
    const responses: WorkerResponse[] = [];
    const engine = new ViewshedWorkerEngine(cache, (msg) => {
      responses.push(msg);
    });

    const sam = createRadarFromPreset('barak_8', ORIGIN, 'sam-z11');
    const shortRoute: readonly GeoPoint[] = [
      destinationPoint(ORIGIN, 90, 45_000),
      destinationPoint(ORIGIN, 90, 10_000),
    ];

    await engine.handleMessage({
      type: 'ANALYZE_PATH',
      requestId: 1,
      radars: [sam],
      target: LOW_SEA_TARGET,
      threat: THREAT_PRESETS.cruise_missile,
      waypoints: shortRoute,
      atmosphere: 'standard',
    });

    const pathRes = responses.find((r) => r.type === 'PATH_RESULT');
    expect(pathRes).toBeDefined();
    if (pathRes && pathRes.type === 'PATH_RESULT') {
      expect(pathRes.analysis.routeDemZoom).toBe(11);
    }

    // Viewshed polar cache must invalidate when switching atmosphere from standard -> maritime_ducting
    await engine.handleMessage({
      type: 'COMPUTE_VIEWSHED',
      requestId: 2,
      radars: [sam],
      target: LOW_SEA_TARGET,
      quality: 'preview',
      atmosphere: 'standard',
    });
    await engine.handleMessage({
      type: 'COMPUTE_VIEWSHED',
      requestId: 3,
      radars: [sam],
      target: LOW_SEA_TARGET,
      quality: 'preview',
      atmosphere: 'maritime_ducting',
    });

    const vsResults = responses.filter((r) => r.type === 'VIEWSHED_RESULT');
    expect(vsResults).toHaveLength(2);
    const stdArea = vsResults[0]?.type === 'VIEWSHED_RESULT' ? vsResults[0].stats.coverageAreaKm2 : 0;
    const ductArea = vsResults[1]?.type === 'VIEWSHED_RESULT' ? vsResults[1].stats.coverageAreaKm2 : 0;
    expect(ductArea).toBeGreaterThan(stdArea);
  });
});
