import { describe, expect, it } from 'vitest';
import { createRadarFromPreset } from '../../data';
import {
  generateBrochureEnvelope,
  haversineDistanceMeters,
  isAzimuthInSector,
  initialBearingDeg,
} from '../../physics';

const ORIGIN = { lat: 24.18, lng: 120.58 };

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
