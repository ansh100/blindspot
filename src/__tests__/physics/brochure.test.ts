import { describe, expect, it } from 'vitest';
import { createRadarFromPreset } from '../../data';
import {
  compositeViewsheds,
  computeCoverageVsBrochurePct,
  computeRadarPolarViewshed,
  destinationPoint,
  evaluateUndergroundMslHint,
  generateBrochureEnvelope,
  haversineDistanceMeters,
  initialBearingDeg,
  isAzimuthInSector,
  theoreticalRadarBrochureAreaKm2,
} from '../../physics';
import type { TargetProfile, ViewshedStats } from '../../types';

const ORIGIN = { lat: 24.18, lng: 120.58 };
const FLAT_DEM = (): number => 0;

function makeStats(overrides: Partial<ViewshedStats>): ViewshedStats {
  return {
    activeRadarCount: 1,
    demZoom: 9,
    computeTimeMs: 100,
    tilesFetched: 4,
    tilesCached: 0,
    tileErrors: 0,
    coverageAreaKm2: 1000,
    overlapAreaKm2: 0,
    brochureAreaKm2: 10000,
    coverageVsBrochurePct: 10,
    siteGroundElevationsM: {},
    ...overrides,
  };
}

describe('brochure range envelope generator', () => {
  it('generates a closed omni circle at RCS-scaled range', () => {
    const radar = createRadarFromPreset('s400', ORIGIN, 'b1', {
      refRangeKm: 200,
      maxInstrumentalRangeKm: 400,
      sectorEnabled: false,
    });
    const env = generateBrochureEnvelope(radar, 0.0625, 64); // 0.5x range = 100 km
    expect(env.isSector).toBe(false);
    expect(env.effectiveRangeKm).toBeCloseTo(100, 6);
    expect(env.ring.length).toBe(65);
    expect(env.ring[0]).toEqual(env.ring[env.ring.length - 1]);

    for (const pt of env.ring) {
      expect(haversineDistanceMeters(ORIGIN, pt) / 1000).toBeCloseTo(100, 0);
    }
  });

  it('generates a closed north-wrapping directional sector wedge', () => {
    const radar = createRadarFromPreset('patriot_pac3', ORIGIN, 'b2', {
      refRangeKm: 100,
      maxInstrumentalRangeKm: 180,
      sectorEnabled: true,
      sectorAzimuthDeg: 355,
      sectorWidthDeg: 40, // [335°, 15°]
    });
    const env = generateBrochureEnvelope(radar, 1.0, 90);
    expect(env.isSector).toBe(true);
    expect(env.ring[0]).toEqual(ORIGIN);
    expect(env.ring[env.ring.length - 1]).toEqual(ORIGIN);

    const arcPoints = env.ring.slice(1, -1);
    expect(arcPoints.length).toBeGreaterThanOrEqual(5);
    for (const pt of arcPoints) {
      expect(haversineDistanceMeters(ORIGIN, pt) / 1000).toBeCloseTo(100, 0);
      expect(isAzimuthInSector(initialBearingDeg(ORIGIN, pt), 355, 40, true)).toBe(true);
    }
  });

  it('returns an empty ring for zero RCS', () => {
    const radar = createRadarFromPreset('custom', ORIGIN, 'b3');
    const env = generateBrochureEnvelope(radar, 0);
    expect(env.effectiveRangeKm).toBe(0);
    expect(env.ring).toEqual([]);
  });
});

describe('Myth vs. Reality brochure area and percentage math', () => {
  it('computes theoretical single-radar brochure area for omni and sector radars', () => {
    const omni = createRadarFromPreset('custom', ORIGIN, 'o1', {
      refRangeKm: 100,
      maxInstrumentalRangeKm: 150,
      sectorEnabled: false,
    });
    expect(theoreticalRadarBrochureAreaKm2(omni, 1.0)).toBeCloseTo(Math.PI * 100 * 100, 2);

    const sector = createRadarFromPreset('patriot_pac3', ORIGIN, 's1', {
      refRangeKm: 100,
      maxInstrumentalRangeKm: 150,
      sectorEnabled: true,
      sectorWidthDeg: 120,
    });
    expect(theoreticalRadarBrochureAreaKm2(sector, 1.0)).toBeCloseTo(
      (Math.PI * 100 * 100) / 3,
      2,
    );
    expect(theoreticalRadarBrochureAreaKm2(omni, 0)).toBe(0);
  });

  it('clamps coverage vs brochure percentage safely to [0, 100]', () => {
    expect(computeCoverageVsBrochurePct(1384, 33756)).toBeCloseTo(4.1, 1);
    expect(computeCoverageVsBrochurePct(500, 0)).toBe(0);
    expect(computeCoverageVsBrochurePct(0, 1000)).toBe(0);
    expect(computeCoverageVsBrochurePct(1500, 1000)).toBe(100);
    expect(computeCoverageVsBrochurePct(Number.NaN, 1000)).toBe(0);
  });

  it('integrates union brochure area across overlapping flat-terrain radars (~100%) and masked walls', () => {
    const target: TargetProfile = {
      altitudeMeters: 2000,
      altitudeReference: 'agl',
      rcsM2: 1.0,
      rcsPresetId: 'reference_1m2',
    };

    const r1 = createRadarFromPreset('custom', ORIGIN, 'r1', {
      refRangeKm: 40,
      maxInstrumentalRangeKm: 40,
    });
    const r2 = createRadarFromPreset('custom', destinationPoint(ORIGIN, 90, 25_000), 'r2', {
      refRangeKm: 40,
      maxInstrumentalRangeKm: 40,
    });

    const p1 = computeRadarPolarViewshed(r1, target, FLAT_DEM, { numRays: 90, numSteps: 60 });
    const p2 = computeRadarPolarViewshed(r2, target, FLAT_DEM, { numRays: 90, numSteps: 60 });
    expect(p1 && p2).not.toBeNull();
    if (!p1 || !p2) return;

    const flatComp = compositeViewsheds([p1, p2], 128);
    expect(flatComp).not.toBeNull();
    expect(flatComp?.coverageVsBrochurePct ?? 0).toBeGreaterThan(95);
    expect(flatComp?.brochureAreaKm2 ?? 0).toBeLessThan(Math.PI * 40 * 40 * 2); // Union < sum

    // 2,000 m ring wall at 20 km slashes coverage % far below 100%
    const ringWallDem = (pt: { readonly lat: number; readonly lng: number }): number => {
      const d = haversineDistanceMeters(ORIGIN, pt) / 1000;
      return d >= 19.5 && d <= 20.5 ? 2000 : 0;
    };
    const lowTarget: TargetProfile = { ...target, altitudeMeters: 200 };
    const rWall = createRadarFromPreset('custom', ORIGIN, 'rw', {
      refRangeKm: 80,
      maxInstrumentalRangeKm: 80,
    });
    const pWall = computeRadarPolarViewshed(rWall, lowTarget, ringWallDem, {
      numRays: 90,
      numSteps: 160,
    });
    expect(pWall).not.toBeNull();
    if (!pWall) return;
    const wallComp = compositeViewsheds([pWall], 128);
    expect(wallComp?.coverageVsBrochurePct ?? 100).toBeLessThan(15);
  });
});

describe('underground MSL guardrail logic', () => {
  const leh = createRadarFromPreset('s400', { lat: 34.135, lng: 77.545 }, 'leh');
  const chushul = createRadarFromPreset('akash_ng', { lat: 33.62, lng: 78.66 }, 'chu');
  const awacs = createRadarFromPreset('awacs', { lat: 23.62, lng: 121.95 }, 'aw');

  it('triggers below_terrain when MSL target sits beneath ground radar elevations', () => {
    const hint = evaluateUndergroundMslHint(
      { altitudeMeters: 3000, altitudeReference: 'msl', rcsM2: 0.1, rcsPresetId: 'cruise_missile' },
      [leh, chushul],
      makeStats({
        coverageAreaKm2: 0,
        siteGroundElevationsM: { leh: 3253, chu: 4318 },
      }),
    );
    expect(hint.triggered).toBe(true);
    expect(hint.reason).toBe('below_terrain');
    expect(hint.minSiteGroundElevM).toBe(3253);
  });

  it('triggers zero_coverage when MSL target produces 0 km² even above known site DEM', () => {
    const hint = evaluateUndergroundMslHint(
      { altitudeMeters: 3400, altitudeReference: 'msl', rcsM2: 0.1, rcsPresetId: 'cruise_missile' },
      [leh],
      makeStats({ coverageAreaKm2: 0, siteGroundElevationsM: { leh: 3253 } }),
    );
    expect(hint.triggered).toBe(true);
    expect(hint.reason).toBe('zero_coverage');
  });

  it('does not trigger for AGL targets, above-terrain MSL with coverage, or AWACS-only sea level', () => {
    const aglHint = evaluateUndergroundMslHint(
      { altitudeMeters: 120, altitudeReference: 'agl', rcsM2: 0.1, rcsPresetId: 'cruise_missile' },
      [leh],
      makeStats({ coverageAreaKm2: 0, siteGroundElevationsM: { leh: 3253 } }),
    );
    expect(aglHint.triggered).toBe(false);

    const seaHint = evaluateUndergroundMslHint(
      { altitudeMeters: 100, altitudeReference: 'msl', rcsM2: 0.1, rcsPresetId: 'cruise_missile' },
      [awacs],
      makeStats({ coverageAreaKm2: 50000, siteGroundElevationsM: { aw: 0 } }),
    );
    expect(seaHint.triggered).toBe(false);
  });
});
