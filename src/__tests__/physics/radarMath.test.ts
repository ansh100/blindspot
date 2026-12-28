import { describe, expect, it } from 'vitest';
import { createRadarFromPreset, S400_40V6M_MOUNT_M } from '../../data';
import {
  destinationPoint,
  earthCurvatureDropMeters,
  EFFECTIVE_EARTH_RADIUS_M,
  effectiveRadarMountHeightMeters,
  effectiveRangeKmForRcs,
  elevationAngleRad,
  geoToMercatorNormalized,
  haversineDistanceMeters,
  initialBearingDeg,
  isAzimuthInSector,
  mercatorNormalizedToGeo,
  normalizeDegrees,
  radarAltitudeMsl,
  radarHorizonKm,
  radarHorizonMeters,
  shortestAngularDifferenceDeg,
  targetAltitudeMsl,
} from '../../physics';

describe('4/3-Earth curvature drop and radar horizon', () => {
  it('computes curvature drop using R_eff = 8495 km', () => {
    expect(earthCurvatureDropMeters(0)).toBe(0);
    expect(earthCurvatureDropMeters(-1000)).toBe(0);
    const drop100km = earthCurvatureDropMeters(100_000);
    const expected = (100_000 * 100_000) / (2 * EFFECTIVE_EARTH_RADIUS_M);
    expect(drop100km).toBeCloseTo(expected, 6);
    expect(drop100km).toBeCloseTo(588.58, 1);
  });

  it('matches classic radar horizon sanity check (20 m mast vs 50 m target ≈ 47.6 km)', () => {
    const horizonKm = radarHorizonKm(20, 50);
    expect(horizonKm).toBeCloseTo(47.58, 1);
    expect(radarHorizonMeters(0, 0)).toBe(0);
    expect(radarHorizonMeters(-10, -5)).toBe(0);

    // AWACS at 9,000 m MSL vs 100 m target exceeds 430 km
    expect(radarHorizonKm(9000, 100)).toBeGreaterThan(430);
  });

  it('computes curvature-adjusted elevation angles', () => {
    const flatAtZero = elevationAngleRad(0, 0, 10_000);
    expect(flatAtZero).toBeLessThan(0); // Curvature pulls distant zero-elev point below horizontal
    const elevated = elevationAngleRad(2000, 100, 10_000);
    expect(elevated).toBeGreaterThan(0);
  });
});

describe('RCS fourth-root range scaling', () => {
  it('scales detection range as (sigma / 1.0)^0.25 and respects instrumental cap', () => {
    expect(effectiveRangeKmForRcs(200, 1.0)).toBeCloseTo(200, 6);
    expect(effectiveRangeKmForRcs(200, 16.0)).toBeCloseTo(400, 6);
    expect(effectiveRangeKmForRcs(200, 0.0625)).toBeCloseTo(100, 6);
    expect(effectiveRangeKmForRcs(200, 0.0001)).toBeCloseTo(20, 6);
    expect(effectiveRangeKmForRcs(250, 0.1)).toBeCloseTo(250 * 0.1 ** 0.25, 6);

    // Instrumental cap
    expect(effectiveRangeKmForRcs(200, 16.0, 300)).toBe(300);

    // Non-positive or invalid inputs yield 0
    expect(effectiveRangeKmForRcs(0, 1.0)).toBe(0);
    expect(effectiveRangeKmForRcs(200, 0)).toBe(0);
    expect(effectiveRangeKmForRcs(200, -1)).toBe(0);
    expect(effectiveRangeKmForRcs(Number.NaN, 1.0)).toBe(0);
  });
});

describe('azimuth normalization and sector wrap-around', () => {
  it('normalizes degrees into [0, 360) without -0', () => {
    expect(normalizeDegrees(0)).toBe(0);
    expect(normalizeDegrees(-360)).toBe(0);
    expect(normalizeDegrees(360)).toBe(0);
    expect(normalizeDegrees(-15)).toBe(345);
    expect(normalizeDegrees(725)).toBe(5);
    expect(normalizeDegrees(Number.NaN)).toBe(0);
  });

  it('computes signed shortest angular difference in (-180, 180]', () => {
    expect(shortestAngularDifferenceDeg(5, 355)).toBe(10);
    expect(shortestAngularDifferenceDeg(355, 5)).toBe(-10);
    expect(shortestAngularDifferenceDeg(180, 0)).toBe(180);
    expect(shortestAngularDifferenceDeg(0, 180)).toBe(180);
    expect(shortestAngularDifferenceDeg(90, 90)).toBe(0);
  });

  it('wraps directional sectors cleanly across 0°/360° north (350°–10°)', () => {
    // Sector centered at 0°, width 20° => [350°, 10°]
    expect(isAzimuthInSector(350, 0, 20, true)).toBe(true);
    expect(isAzimuthInSector(355, 0, 20, true)).toBe(true);
    expect(isAzimuthInSector(0, 0, 20, true)).toBe(true);
    expect(isAzimuthInSector(360, 0, 20, true)).toBe(true);
    expect(isAzimuthInSector(10, 0, 20, true)).toBe(true);
    expect(isAzimuthInSector(349.5, 0, 20, true)).toBe(false);
    expect(isAzimuthInSector(10.5, 0, 20, true)).toBe(false);
    expect(isAzimuthInSector(180, 0, 20, true)).toBe(false);

    // Asymmetric north wrap: center 355°, width 30° => [340°, 10°]
    expect(isAzimuthInSector(340, 355, 30, true)).toBe(true);
    expect(isAzimuthInSector(9.9, 355, 30, true)).toBe(true);
    expect(isAzimuthInSector(10.1, 355, 30, true)).toBe(false);

    // Disabled or 360° sector covers every azimuth
    expect(isAzimuthInSector(180, 0, 20, false)).toBe(true);
    expect(isAzimuthInSector(180, 0, 360, true)).toBe(true);
    expect(isAzimuthInSector(0, 0, 0, true)).toBe(false);
  });
});

describe('altitude references, geodesics, and Mercator projection', () => {
  it('resolves S-400 40V6M mast, AGL, and MSL altitudes accurately', () => {
    const s400Stowed = createRadarFromPreset('s400', { lat: 34, lng: 77 }, 'r1');
    const s400Mast = createRadarFromPreset('s400', { lat: 34, lng: 77 }, 'r2', {
      mastExtended40V6M: true,
    });
    const awacs = createRadarFromPreset('awacs', { lat: 24, lng: 121 }, 'r3');

    expect(effectiveRadarMountHeightMeters(s400Stowed)).toBe(8);
    expect(effectiveRadarMountHeightMeters(s400Mast)).toBe(S400_40V6M_MOUNT_M);
    expect(radarAltitudeMsl(s400Mast, 3200)).toBe(3240);
    expect(radarAltitudeMsl(awacs, 100)).toBe(9000);

    expect(
      targetAltitudeMsl({ altitudeMeters: 120, altitudeReference: 'agl', rcsM2: 1, rcsPresetId: 'reference_1m2' }, 4500),
    ).toBe(4620);
    expect(
      targetAltitudeMsl({ altitudeMeters: 120, altitudeReference: 'msl', rcsM2: 1, rcsPresetId: 'reference_1m2' }, 4500),
    ).toBe(120);
  });

  it('round-trips geodesic destination, distance, and initial bearing', () => {
    const origin = { lat: 34.135, lng: 77.545 };
    const distM = 75_000;
    const bearing = 123;
    const dest = destinationPoint(origin, bearing, distM);
    expect(haversineDistanceMeters(origin, dest)).toBeCloseTo(distM, -1);
    expect(initialBearingDeg(origin, dest)).toBeCloseTo(bearing, 1);

    const same = destinationPoint(origin, 45, 0);
    expect(same).toEqual(origin);
  });

  it('round-trips normalized Web Mercator projection', () => {
    const point = { lat: 24.35, lng: 120.05 };
    const merc = geoToMercatorNormalized(point);
    expect(merc.x).toBeGreaterThan(0);
    expect(merc.x).toBeLessThan(1);
    expect(merc.y).toBeGreaterThan(0);
    expect(merc.y).toBeLessThan(1);

    const back = mercatorNormalizedToGeo(merc);
    expect(back.lat).toBeCloseTo(point.lat, 6);
    expect(back.lng).toBeCloseTo(point.lng, 6);
  });
});
