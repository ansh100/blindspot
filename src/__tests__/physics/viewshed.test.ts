import { describe, expect, it } from 'vitest';
import { createRadarFromPreset } from '../../data';
import {
  colorForCoverageCount,
  compositeViewsheds,
  computeRadarPolarViewshed,
  destinationPoint,
  haversineDistanceMeters,
  initialBearingDeg,
  isAzimuthInSector,
  radarHorizonKm,
  samplePolarViewshed,
  VIEWSHED_COLORS,
} from '../../physics';
import type { TargetProfile } from '../../types';

const ORIGIN = { lat: 30.0, lng: 70.0 };
const FLAT_DEM = (): number => 0;

function makeTarget(
  altitudeMeters: number,
  altitudeReference: 'agl' | 'msl',
  rcsM2 = 1.0,
): TargetProfile {
  return {
    altitudeMeters,
    altitudeReference,
    rcsM2,
    rcsPresetId: rcsM2 === 1.0 ? 'reference_1m2' : 'custom',
  };
}

describe('360-degree viewshed raycaster', () => {
  it('produces a full unobstructed green circle on flat terrain when target is within horizon', () => {
    const radar = createRadarFromPreset('custom', ORIGIN, 'r-flat', {
      refRangeKm: 50,
      maxInstrumentalRangeKm: 50,
      mountHeightMeters: 20,
      mountReference: 'agl',
      sectorEnabled: false,
      sectorWidthDeg: 360,
    });
    const target = makeTarget(1000, 'agl', 1.0); // Horizon ≈ 148.7 km > 50 km range

    const polar = computeRadarPolarViewshed(radar, target, FLAT_DEM, {
      numRays: 180,
      numSteps: 100,
    });
    expect(polar).not.toBeNull();
    if (!polar) return;

    const visibleCells = polar.visibility.reduce((sum, v) => sum + v, 0);
    expect(visibleCells).toBe(polar.visibility.length);

    const composite = compositeViewsheds([polar], 160);
    expect(composite).not.toBeNull();
    if (!composite) return;

    const expectedAreaKm2 = Math.PI * 50 * 50;
    expect(composite.coverageAreaKm2).toBeGreaterThan(expectedAreaKm2 * 0.94);
    expect(composite.coverageAreaKm2).toBeLessThan(expectedAreaKm2 * 1.06);
    expect(composite.overlapAreaKm2).toBe(0);

    // Center pixel must be green (single coverage)
    const centerIdx = Math.floor(composite.height / 2) * composite.width + Math.floor(composite.width / 2);
    expect(composite.coverageCounts[centerIdx]).toBe(1);
    expect(composite.rgba[centerIdx * 4]).toBe(VIEWSHED_COLORS.single.r);
    expect(composite.rgba[centerIdx * 4 + 1]).toBe(VIEWSHED_COLORS.single.g);
    expect(composite.rgba[centerIdx * 4 + 2]).toBe(VIEWSHED_COLORS.single.b);
    expect(composite.rgba[centerIdx * 4 + 3]).toBe(VIEWSHED_COLORS.single.a);

    // Corner pixel outside circle must be transparent
    expect(composite.coverageCounts[0]).toBe(0);
    expect(composite.rgba[3]).toBe(0);
  });

  it('truncates flat-Earth visibility at the analytic 4/3-Earth radar horizon (~47.6 km)', () => {
    const radar = createRadarFromPreset('custom', ORIGIN, 'r-horizon', {
      refRangeKm: 100,
      maxInstrumentalRangeKm: 100,
      mountHeightMeters: 20,
      mountReference: 'agl',
      sectorEnabled: false,
      sectorWidthDeg: 360,
    });
    const target = makeTarget(50, 'agl', 1.0);
    const expectedHorizonKm = radarHorizonKm(20, 50); // ≈ 47.58 km

    const polar = computeRadarPolarViewshed(radar, target, FLAT_DEM, {
      numRays: 72,
      numSteps: 200, // 500 m step resolution
    });
    expect(polar).not.toBeNull();
    if (!polar) return;

    const insidePt = destinationPoint(ORIGIN, 90, (expectedHorizonKm - 2) * 1000);
    const outsidePt = destinationPoint(ORIGIN, 90, (expectedHorizonKm + 2) * 1000);
    expect(samplePolarViewshed(polar, insidePt)).toBe(1);
    expect(samplePolarViewshed(polar, outsidePt)).toBe(0);
  });

  it('casts a complete shadow behind a 2,000 m mountain wall at 20 km', () => {
    const radar = createRadarFromPreset('custom', ORIGIN, 'r-wall', {
      refRangeKm: 80,
      maxInstrumentalRangeKm: 80,
      mountHeightMeters: 20,
      mountReference: 'agl',
      sectorEnabled: false,
      sectorWidthDeg: 360,
    });
    const target = makeTarget(200, 'agl', 1.0);

    // Full 360° ring wall from 19.5 km to 20.5 km, height 2,000 m
    const ringWallDem = (point: { readonly lat: number; readonly lng: number }): number => {
      const distKm = haversineDistanceMeters(ORIGIN, point) / 1000;
      return distKm >= 19.5 && distKm <= 20.5 ? 2000 : 0;
    };

    const polar = computeRadarPolarViewshed(radar, target, ringWallDem, {
      numRays: 120,
      numSteps: 200, // 400 m step -> guaranteed to hit 1 km wall
    });
    expect(polar).not.toBeNull();
    if (!polar) return;

    for (const azimuth of [0, 45, 90, 180, 270]) {
      expect(samplePolarViewshed(polar, destinationPoint(ORIGIN, azimuth, 10_000))).toBe(1);
      expect(samplePolarViewshed(polar, destinationPoint(ORIGIN, azimuth, 18_500))).toBe(1);
      expect(samplePolarViewshed(polar, destinationPoint(ORIGIN, azimuth, 25_000))).toBe(0);
      expect(samplePolarViewshed(polar, destinationPoint(ORIGIN, azimuth, 45_000))).toBe(0);
      expect(samplePolarViewshed(polar, destinationPoint(ORIGIN, azimuth, 75_000))).toBe(0);
    }

    // Directional eastern wall leaves western azimuth unobstructed
    const eastWallDem = (point: { readonly lat: number; readonly lng: number }): number => {
      const distKm = haversineDistanceMeters(ORIGIN, point) / 1000;
      if (distKm < 19.5 || distKm > 20.5) return 0;
      const bearing = initialBearingDeg(ORIGIN, point);
      return isAzimuthInSector(bearing, 90, 60, true) ? 2000 : 0;
    };
    const dirPolar = computeRadarPolarViewshed(radar, target, eastWallDem, {
      numRays: 120,
      numSteps: 200,
    });
    expect(dirPolar).not.toBeNull();
    if (!dirPolar) return;

    expect(samplePolarViewshed(dirPolar, destinationPoint(ORIGIN, 90, 35_000))).toBe(0);
    expect(samplePolarViewshed(dirPolar, destinationPoint(ORIGIN, 270, 35_000))).toBe(1);
  });

  it('distinguishes AGL vs MSL target altitudes over elevated plateaus', () => {
    const radar = createRadarFromPreset('custom', ORIGIN, 'r-plateau', {
      refRangeKm: 40,
      maxInstrumentalRangeKm: 40,
      mountHeightMeters: 20,
      mountReference: 'agl',
    });
    const plateauDem = (): number => 3000;

    // 500 m MSL is underground on a 3,000 m plateau -> invisible
    const mslLow = computeRadarPolarViewshed(radar, makeTarget(500, 'msl'), plateauDem, {
      numRays: 36,
      numSteps: 40,
    });
    // 500 m AGL = 3,500 m MSL -> visible
    const aglLow = computeRadarPolarViewshed(radar, makeTarget(500, 'agl'), plateauDem, {
      numRays: 36,
      numSteps: 40,
    });
    // 4,000 m MSL = 1,000 m above plateau -> visible
    const mslHigh = computeRadarPolarViewshed(radar, makeTarget(4000, 'msl'), plateauDem, {
      numRays: 36,
      numSteps: 40,
    });

    expect(mslLow?.visibility.some((v) => v === 1)).toBe(false);
    expect(aglLow?.visibility.every((v) => v === 1)).toBe(true);
    expect(mslHigh?.visibility.every((v) => v === 1)).toBe(true);
  });

  it('clips north-wrapping 350°–10° sector accurately during raycasting', () => {
    const radar = createRadarFromPreset('patriot_pac3', ORIGIN, 'r-sector', {
      refRangeKm: 50,
      maxInstrumentalRangeKm: 50,
      mountHeightMeters: 20,
      sectorEnabled: true,
      sectorAzimuthDeg: 0,
      sectorWidthDeg: 20,
    });
    const polar = computeRadarPolarViewshed(radar, makeTarget(1000, 'agl'), FLAT_DEM, {
      numRays: 360,
      numSteps: 50,
    });
    expect(polar).not.toBeNull();
    if (!polar) return;

    expect(samplePolarViewshed(polar, destinationPoint(ORIGIN, 355, 25_000))).toBe(1);
    expect(samplePolarViewshed(polar, destinationPoint(ORIGIN, 0, 25_000))).toBe(1);
    expect(samplePolarViewshed(polar, destinationPoint(ORIGIN, 5, 25_000))).toBe(1);
    expect(samplePolarViewshed(polar, destinationPoint(ORIGIN, 20, 25_000))).toBe(0);
    expect(samplePolarViewshed(polar, destinationPoint(ORIGIN, 180, 25_000))).toBe(0);
    expect(samplePolarViewshed(polar, destinationPoint(ORIGIN, 340, 25_000))).toBe(0);
  });

  it('supports AWACS airborne look-down beyond ground radar horizon', () => {
    const awacs = createRadarFromPreset('awacs', ORIGIN, 'r-awacs', {
      refRangeKm: 300,
      maxInstrumentalRangeKm: 300,
      mountHeightMeters: 9000,
      mountReference: 'msl',
    });
    const polar = computeRadarPolarViewshed(awacs, makeTarget(100, 'agl'), FLAT_DEM, {
      numRays: 36,
      numSteps: 100,
    });
    expect(polar).not.toBeNull();
    if (!polar) return;

    expect(samplePolarViewshed(polar, destinationPoint(ORIGIN, 90, 250_000))).toBe(1);
  });

  it('handles cancellation cleanly in polar raycasting and compositing', () => {
    const radar = createRadarFromPreset('s400', ORIGIN, 'r-cancel');
    const cancelledPolar = computeRadarPolarViewshed(radar, makeTarget(500, 'agl'), FLAT_DEM, {
      numRays: 60,
      numSteps: 30,
      shouldCancel: () => true,
    });
    expect(cancelledPolar).toBeNull();

    const polar = computeRadarPolarViewshed(radar, makeTarget(500, 'agl'), FLAT_DEM, {
      numRays: 36,
      numSteps: 20,
    });
    expect(polar).not.toBeNull();
    if (!polar) return;
    expect(compositeViewsheds([polar], 64, () => true)).toBeNull();
  });
});

describe('multi-radar overlap compositing', () => {
  it('maps 0, 1, 2, and 3+ overlapping radars to transparent, green, cyan, and amber', () => {
    expect(colorForCoverageCount(0)).toEqual(VIEWSHED_COLORS.blindSpot);
    expect(colorForCoverageCount(1)).toEqual(VIEWSHED_COLORS.single);
    expect(colorForCoverageCount(2)).toEqual(VIEWSHED_COLORS.dual);
    expect(colorForCoverageCount(3)).toEqual(VIEWSHED_COLORS.multi);
    expect(colorForCoverageCount(5)).toEqual(VIEWSHED_COLORS.multi);

    const target = makeTarget(2000, 'agl', 1.0);
    const r1 = createRadarFromPreset('custom', ORIGIN, 'r1', {
      refRangeKm: 40,
      maxInstrumentalRangeKm: 40,
    });
    const r2 = createRadarFromPreset('custom', destinationPoint(ORIGIN, 90, 25_000), 'r2', {
      refRangeKm: 40,
      maxInstrumentalRangeKm: 40,
    });
    const r3 = createRadarFromPreset('custom', destinationPoint(ORIGIN, 90, 12_500), 'r3', {
      refRangeKm: 40,
      maxInstrumentalRangeKm: 40,
    });

    const p1 = computeRadarPolarViewshed(r1, target, FLAT_DEM, { numRays: 90, numSteps: 60 });
    const p2 = computeRadarPolarViewshed(r2, target, FLAT_DEM, { numRays: 90, numSteps: 60 });
    const p3 = computeRadarPolarViewshed(r3, target, FLAT_DEM, { numRays: 90, numSteps: 60 });
    expect(p1 && p2 && p3).not.toBeNull();
    if (!p1 || !p2 || !p3) return;

    const comp = compositeViewsheds([p1, p2, p3], 128);
    expect(comp).not.toBeNull();
    if (!comp) return;

    let saw1 = false;
    let saw2 = false;
    let saw3 = false;
    for (let i = 0; i < comp.coverageCounts.length; i++) {
      const c = comp.coverageCounts[i] ?? 0;
      const alpha = comp.rgba[i * 4 + 3] ?? 0;
      if (c === 1) {
        saw1 = true;
        expect(comp.rgba[i * 4]).toBe(VIEWSHED_COLORS.single.r);
        expect(alpha).toBe(VIEWSHED_COLORS.single.a);
      } else if (c === 2) {
        saw2 = true;
        expect(comp.rgba[i * 4]).toBe(VIEWSHED_COLORS.dual.r);
        expect(alpha).toBe(VIEWSHED_COLORS.dual.a);
      } else if (c >= 3) {
        saw3 = true;
        expect(comp.rgba[i * 4]).toBe(VIEWSHED_COLORS.multi.r);
        expect(alpha).toBe(VIEWSHED_COLORS.multi.a);
      }
    }

    expect(saw1).toBe(true);
    expect(saw2).toBe(true);
    expect(saw3).toBe(true);
    expect(comp.overlapAreaKm2).toBeGreaterThan(0);
    expect(comp.coverageAreaKm2).toBeGreaterThan(comp.overlapAreaKm2);
  });

  it('handles empty polar array safely', () => {
    const empty = compositeViewsheds([], 128);
    expect(empty).not.toBeNull();
    expect(empty?.width).toBe(0);
    expect(empty?.height).toBe(0);
    expect(empty?.bounds).toBeNull();
    expect(empty?.coverageAreaKm2).toBe(0);
  });
});
