import { compressToEncodedURIComponent } from 'lz-string';
import { describe, expect, it } from 'vitest';
import {
  createRadarFromPreset,
  DEFAULT_HOTSPOT,
  MAX_ALTITUDE_M,
  MAX_RCS_M2,
  MIN_ALTITUDE_M,
  MIN_RCS_M2,
  S400_40V6M_MOUNT_M,
} from '../../data';
import {
  createInitialScenarioState,
  MAX_CUSTOM_RANGE_KM,
  MAX_RADARS,
  MAX_WAYPOINTS,
} from '../../state/store';
import type { ShareableScenarioInput } from '../../types';
import { buildTacticalCardSummary, slugifyScenarioFilename } from '../../ui/cardExporter';
import {
  decodeCompactScenario,
  decodeScenarioFromHash,
  encodeScenarioToCompact,
  encodeScenarioToHash,
  extractStateParamFromHash,
  MAX_CUSTOM_TITLE_LEN,
  MAX_ENCODED_STATE_LEN,
  MAX_PITCH,
  MAX_ZOOM,
} from '../../utils/urlState';

describe('urlState codec', () => {
  it('round-trips a full scenario including camera, mast, sector, AWACS, custom radar, and waypoints', () => {
    const s400 = createRadarFromPreset('s400', { lat: 34.1526, lng: 77.5771 }, 'r-s400', {
      label: 'S-400 Leh',
      mastExtended40V6M: true,
      mountHeightMeters: S400_40V6M_MOUNT_M,
    });
    const patriot = createRadarFromPreset('patriot_pac3', { lat: 33.91, lng: 77.22 }, 'r-pat', {
      label: 'Patriot East',
      sectorEnabled: true,
      sectorAzimuthDeg: 135,
      sectorWidthDeg: 90,
    });
    const awacs = createRadarFromPreset('awacs', { lat: 34.55, lng: 76.8 }, 'r-awacs', {
      label: 'E-3 Watch',
      enabled: false,
      mountHeightMeters: 10500,
    });
    const custom = createRadarFromPreset('custom', { lat: 33.6, lng: 78.4 }, 'r-custom', {
      label: 'Alpine Gap Filler',
      refRangeKm: 220,
      maxInstrumentalRangeKm: 330,
      mountReference: 'msl',
      mountHeightMeters: 4500,
    });

    const input: ShareableScenarioInput = {
      hotspotId: 'taiwan_strait',
      customTitle: 'Custom Ladakh Valley Ambush',
      camera: {
        center: { lat: 34.08123, lng: 78.24567 },
        zoom: 8.75,
        pitch: 42.5,
        bearing: -27.5,
        is3D: true,
      },
      showBrochure: false,
      target: {
        altitudeMeters: 2400,
        altitudeReference: 'msl',
        rcsM2: 0.05,
        rcsPresetId: 'owa_drone',
      },
      radars: [s400, patriot, awacs, custom],
      threatId: 'stealth_jet',
      waypoints: [
        { lat: 34.7, lng: 79.1 },
        { lat: 34.2, lng: 78.4 },
        { lat: 34.1, lng: 77.6 },
      ],
    };

    const hash = encodeScenarioToHash(input);
    expect(hash.startsWith('#s=')).toBe(true);

    const decoded = decodeScenarioFromHash(hash);
    expect(decoded.kind).toBe('ok');
    if (decoded.kind !== 'ok') return;

    const s = decoded.scenario;
    expect(s.hotspotId).toBe('taiwan_strait');
    expect(s.customTitle).toBe('Custom Ladakh Valley Ambush');
    expect(s.showBrochure).toBe(false);
    expect(s.camera.center.lat).toBeCloseTo(34.08123, 5);
    expect(s.camera.center.lng).toBeCloseTo(78.24567, 5);
    expect(s.camera.zoom).toBe(8.75);
    expect(s.camera.pitch).toBe(42.5);
    expect(s.camera.bearing).toBe(-27.5);
    expect(s.camera.is3D).toBe(true);

    expect(s.target).toEqual({
      altitudeMeters: 2400,
      altitudeReference: 'msl',
      rcsM2: 0.05,
      rcsPresetId: 'owa_drone',
    });

    expect(s.radars).toHaveLength(4);
    expect(s.radars[0]?.label).toBe('S-400 Leh');
    expect(s.radars[0]?.mastExtended40V6M).toBe(true);
    expect(s.radars[0]?.mountHeightMeters).toBe(S400_40V6M_MOUNT_M);

    expect(s.radars[1]?.sectorEnabled).toBe(true);
    expect(s.radars[1]?.sectorAzimuthDeg).toBe(135);
    expect(s.radars[1]?.sectorWidthDeg).toBe(90);

    expect(s.radars[2]?.enabled).toBe(false);
    expect(s.radars[2]?.mountReference).toBe('msl');
    expect(s.radars[2]?.mountHeightMeters).toBe(10500);

    expect(s.radars[3]?.label).toBe('Alpine Gap Filler');
    expect(s.radars[3]?.refRangeKm).toBe(220);
    expect(s.radars[3]?.mountReference).toBe('msl');
    expect(s.radars[3]?.mountHeightMeters).toBe(4500);

    expect(s.threatId).toBe('stealth_jet');
    expect(s.waypoints).toEqual([
      { lat: 34.7, lng: 79.1 },
      { lat: 34.2, lng: 78.4 },
      { lat: 34.1, lng: 77.6 },
    ]);
  });

  it('preserves an explicit empty waypoints array on round-trip', () => {
    const base = createInitialScenarioState(DEFAULT_HOTSPOT);
    const hash = encodeScenarioToHash({
      hotspotId: base.hotspot.id,
      camera: {
        center: { lat: 34.0, lng: 78.0 },
        zoom: 7.4,
        pitch: 0,
        bearing: 0,
        is3D: false,
      },
      showBrochure: true,
      target: base.target,
      radars: base.radars,
      threatId: base.threatId,
      waypoints: [],
    });

    const decoded = decodeScenarioFromHash(hash);
    expect(decoded.kind).toBe('ok');
    if (decoded.kind !== 'ok') return;
    expect(decoded.scenario.waypoints).toEqual([]);
    expect(decoded.scenario.customTitle).toBeNull();
  });

  it('omits t3 when terrain3d is false, emits t3=1 when true, and decodes both t3=1 and legacy c[5]', () => {
    const base = createInitialScenarioState(DEFAULT_HOTSPOT);
    const compact2d = encodeScenarioToCompact({
      hotspotId: base.hotspot.id,
      camera: { center: { lat: 34.0, lng: 78.0 }, zoom: 7.4, pitch: 0, bearing: 0, is3D: false },
      showBrochure: true,
      target: base.target,
      radars: base.radars,
      threatId: base.threatId,
      waypoints: base.waypoints,
    });
    expect(compact2d.t3).toBeUndefined();

    const compact3d = encodeScenarioToCompact({
      hotspotId: base.hotspot.id,
      camera: { center: { lat: 34.0, lng: 78.0 }, zoom: 7.4, pitch: 56, bearing: 0, is3D: true },
      showBrochure: true,
      target: base.target,
      radars: base.radars,
      threatId: base.threatId,
      waypoints: base.waypoints,
    });
    expect(compact3d.t3).toBe(1);

    // Decode with t3=1 even if c[5] is omitted or 0
    const decodedT3Only = decodeCompactScenario({
      ...compact2d,
      t3: 1,
    });
    expect(decodedT3Only.kind).toBe('ok');
    if (decodedT3Only.kind === 'ok') {
      expect(decodedT3Only.scenario.camera.is3D).toBe(true);
    }

    // Legacy decode with c[5]=1 and no t3 key
    const decodedLegacy = decodeCompactScenario({
      ...compact2d,
      c: [78.0, 34.0, 7.4, 48, 0, 1],
    });
    expect(decodedLegacy.kind).toBe('ok');
    if (decodedLegacy.kind === 'ok') {
      expect(decodedLegacy.scenario.camera.is3D).toBe(true);
    }
  });

  it('returns kind=none when hash does not carry an s parameter', () => {
    expect(extractStateParamFromHash('')).toBeNull();
    expect(decodeScenarioFromHash('')).toEqual({ kind: 'none' });
    expect(decodeScenarioFromHash('#')).toEqual({ kind: 'none' });
    expect(decodeScenarioFromHash('#foo=bar&baz=1')).toEqual({ kind: 'none' });
  });

  it('handles corrupted, empty, truncated, wrong-version, and oversized payloads safely', () => {
    const validHash = encodeScenarioToHash({
      hotspotId: 'ladakh',
      camera: {
        center: { lat: 34.0, lng: 78.0 },
        zoom: 7.4,
        pitch: 0,
        bearing: 0,
        is3D: false,
      },
      showBrochure: true,
      target: DEFAULT_HOTSPOT.defaultTarget,
      radars: createInitialScenarioState(DEFAULT_HOTSPOT).radars,
      threatId: 'cruise_missile',
      waypoints: DEFAULT_HOTSPOT.sampleWaypoints,
    });

    expect(decodeScenarioFromHash('#s=').kind).toBe('corrupted');
    expect(decodeScenarioFromHash('#s').kind).toBe('corrupted');
    expect(decodeScenarioFromHash('#s=corrupted_garbage_123').kind).toBe('corrupted');
    expect(decodeScenarioFromHash(validHash.slice(0, Math.floor(validHash.length / 2))).kind).toBe(
      'corrupted',
    );
    expect(decodeScenarioFromHash(`#s=${'A'.repeat(MAX_ENCODED_STATE_LEN + 10)}`).kind).toBe(
      'corrupted',
    );

    const wrongVersion = compressToEncodedURIComponent(
      JSON.stringify({ v: 2, c: [78, 34, 7], b: 1, t: [120, 'a', 0.1], r: [] }),
    );
    expect(decodeScenarioFromHash(`#s=${wrongVersion}`).kind).toBe('corrupted');

    const badCamera = compressToEncodedURIComponent(
      JSON.stringify({ v: 1, c: ['oops'], b: 1, t: [120, 'a', 0.1], r: [] }),
    );
    expect(decodeScenarioFromHash(`#s=${badCamera}`).kind).toBe('corrupted');

    const badRadars = compressToEncodedURIComponent(
      JSON.stringify({ v: 1, c: [78, 34, 7], b: 1, t: [120, 'a', 0.1], r: [['unknown_sys', 0, 0, 1, 10, 10, 'a', 0, 0, 360, 0]] }),
    );
    expect(decodeScenarioFromHash(`#s=${badRadars}`).kind).toBe('corrupted');
  });

  it('clamps out-of-range fields and caps oversized radar/waypoint arrays', () => {
    const manyRadars = Array.from({ length: MAX_RADARS + 5 }, (_, i) => [
      'custom',
      195 + i,
      95,
      1,
      900,
      999,
      'a',
      0,
      1,
      300,
      -45,
      'X'.repeat(80),
    ]);
    const manyWaypoints = Array.from({ length: MAX_WAYPOINTS + 4 }, (_, i) => [70 + i, 30]);

    const tampered = compressToEncodedURIComponent(
      JSON.stringify({
        v: 1,
        h: 'invalid_hotspot',
        n: `  ${'T'.repeat(90)}\u0007  `,
        c: [200, 99, 99, 200, 270, 1],
        b: 1,
        t: [999999, 'a', 9999],
        r: manyRadars,
        p: { th: 'unknown_threat', wp: manyWaypoints },
      }),
    );

    const decoded = decodeScenarioFromHash(`#s=${tampered}`);
    expect(decoded.kind).toBe('ok');
    if (decoded.kind !== 'ok') return;

    const s = decoded.scenario;
    expect(s.hotspotId).toBe(DEFAULT_HOTSPOT.id);
    expect(s.customTitle?.length).toBe(MAX_CUSTOM_TITLE_LEN);
    expect(s.camera.zoom).toBe(MAX_ZOOM);
    expect(s.camera.pitch).toBe(MAX_PITCH);
    expect(s.camera.center.lat).toBeLessThanOrEqual(85.0511);
    expect(s.camera.center.lng).toBeGreaterThanOrEqual(-180);
    expect(s.camera.center.lng).toBeLessThanOrEqual(180);
    expect(s.camera.bearing).toBe(-90);
    expect(s.target.altitudeMeters).toBe(MAX_ALTITUDE_M);
    expect(s.target.rcsM2).toBe(MAX_RCS_M2);
    expect(s.radars).toHaveLength(MAX_RADARS);
    expect(s.radars[0]?.refRangeKm).toBe(MAX_CUSTOM_RANGE_KM);
    expect(s.radars[0]?.sectorWidthDeg).toBe(240);
    expect(s.radars[0]?.sectorAzimuthDeg).toBe(315);
    expect(s.radars[0]?.label.length).toBe(36);
    expect(s.threatId).toBe(DEFAULT_HOTSPOT.defaultThreatId);
    expect(s.waypoints).toHaveLength(MAX_WAYPOINTS);

    // Lower bounds check
    const lowTampered = compressToEncodedURIComponent(
      JSON.stringify({
        v: 1,
        c: [78, 34, -5, -10, 0, 0],
        b: 0,
        t: [-50, 'm', 0],
        r: [],
      }),
    );
    const lowDecoded = decodeScenarioFromHash(`#s=${lowTampered}`);
    expect(lowDecoded.kind).toBe('ok');
    if (lowDecoded.kind !== 'ok') return;
    expect(lowDecoded.scenario.camera.zoom).toBe(2);
    expect(lowDecoded.scenario.camera.pitch).toBe(0);
    expect(lowDecoded.scenario.target.altitudeMeters).toBe(MIN_ALTITUDE_M);
    expect(lowDecoded.scenario.target.rcsM2).toBe(MIN_RCS_M2);
    expect(lowDecoded.scenario.target.rcsPresetId).toBe('custom');
  });
});

describe('cardExporter helpers', () => {
  it('slugifies theater names into safe PNG filenames', () => {
    expect(slugifyScenarioFilename('Ladakh / Himalayas')).toBe('blindspot-ladakh-himalayas.png');
    expect(slugifyScenarioFilename('!!!')).toBe('blindspot-scenario.png');
  });

  it('builds tactical card summary with myth-vs-reality and verdict lines', () => {
    const base = createInitialScenarioState(DEFAULT_HOTSPOT);
    const withStats = {
      ...base,
      customTitle: 'Ladakh Ridge Test',
      stats: {
        activeRadarCount: 3,
        demZoom: 9 as const,
        computeTimeMs: 420,
        tilesFetched: 12,
        tilesCached: 4,
        tileErrors: 0,
        coverageAreaKm2: 1384,
        overlapAreaKm2: 120,
        brochureAreaKm2: 33756,
        coverageVsBrochurePct: 4.1,
        siteGroundElevationsM: {},
      },
    };
    const summary = buildTacticalCardSummary(withStats);
    expect(summary.title).toBe('Ladakh Ridge Test');
    expect(summary.mythHeadline).toBe('1,384 km² · 4.1% of brochure');
    expect(summary.sitesLine).toBe('2/3 ACTIVE SITES');
    expect(summary.hasVerdict).toBe(false);
  });
});
