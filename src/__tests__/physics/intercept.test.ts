import { describe, expect, it } from 'vitest';
import { createRadarFromPreset, THREAT_PRESETS } from '../../data';
import {
  analyzeAttackPath,
  computeRouteLengthMeters,
  destinationPoint,
  haversineDistanceMeters,
  initialBearingDeg,
  sampleRouteWaypoints,
} from '../../physics';
import type { GeoPoint, TargetProfile, ThreatProfile } from '../../types';

const ORIGIN: GeoPoint = { lat: 34.0, lng: 78.0 };

const LOW_AGL_TARGET: TargetProfile = {
  altitudeMeters: 150,
  altitudeReference: 'agl',
  rcsM2: 1.0,
  rcsPresetId: 'reference_1m2',
};

const FAST_THREAT: ThreatProfile = {
  ...THREAT_PRESETS.cruise_missile,
  speedKmh: 900, // 250 m/s exact
};

describe('sampleRouteWaypoints & computeRouteLengthMeters', () => {
  it('computes geodesic route length and uniform sample spacing accurately', () => {
    const wp0 = ORIGIN;
    const wp1 = destinationPoint(wp0, 90, 20_000);
    const wp2 = destinationPoint(wp1, 0, 30_000);
    const waypoints = [wp0, wp1, wp2];

    const totalLen = computeRouteLengthMeters(waypoints);
    expect(totalLen).toBeCloseTo(50_000, -1);

    const samples = sampleRouteWaypoints(waypoints, 51);
    expect(samples).toHaveLength(51);
    expect(samples[0]?.distanceKm).toBe(0);
    expect(samples[50]?.distanceKm).toBeCloseTo(50, 2);
    expect(samples[20]?.distanceKm).toBeCloseTo(20, 2);
    expect(samples[10]?.headingDeg).toBeCloseTo(90, 0);
    expect(samples[35]?.headingDeg).toBeCloseTo(0, 0);
    expect(haversineDistanceMeters(samples[50]!.position, wp2)).toBeLessThan(1);
  });

  it('returns empty samples for fewer than 2 waypoints', () => {
    expect(computeRouteLengthMeters([])).toBe(0);
    expect(computeRouteLengthMeters([ORIGIN])).toBe(0);
    expect(sampleRouteWaypoints([ORIGIN], 50)).toEqual([]);
  });
});

describe('analyzeAttackPath', () => {
  it('intercepts a threat flying across flat terrain inside a SAM battery envelope', () => {
    // SAM at ORIGIN, threat flies east from 40 km west to 40 km east at 5 km north of radar
    const radar = createRadarFromPreset('s400', ORIGIN, 'sam-1', {
      label: 'S-400 Alpha',
      refRangeKm: 120,
      maxInstrumentalRangeKm: 150,
      reactionTimeSec: 8,
      missileSpeedMps: 2000,
    });
    const northOffset = destinationPoint(ORIGIN, 0, 5_000);
    const start = destinationPoint(northOffset, 270, 30_000);
    const end = destinationPoint(northOffset, 90, 30_000);

    const result = analyzeAttackPath(
      [start, end],
      [radar],
      LOW_AGL_TARGET,
      FAST_THREAT, // 250 m/s -> 60 km takes 240 s
      () => 100,
      { sampleCount: 121 },
    );

    expect(result).not.toBeNull();
    if (!result) return;

    // 60 km at 900 km/h (250 m/s) = 240 s
    expect(result.totalDistanceKm).toBeCloseTo(60, 0);
    expect(result.totalDurationSec).toBeCloseTo(240, 0);
    expect(result.samples).toHaveLength(121);
    expect(result.samples.some((s) => s.state === 'locked')).toBe(true);

    expect(result.verdict.level).toBe('intercepted');
    expect(result.verdict.label).toBe('INTERCEPTED');
    expect(result.verdict.interceptingRadarId).toBe('sam-1');
    expect(result.verdict.interceptingRadarLabel).toBe('S-400 Alpha');
    expect(result.verdict.interceptKm).not.toBeNull();
    expect(result.verdict.interceptTimeSec).not.toBeNull();
    expect(result.verdict.firstDetectionKm).not.toBeNull();
    expect(result.verdict.firstDetectionTimeSec).not.toBeNull();
    expect(result.verdict.totalLockSec).toBeGreaterThan(20);
    expect(result.verdict.peakSimultaneousLocks).toBe(1);
  });

  it('produces a mountain-masked leaker when a 2,000 m mountain wall blocks line of sight', () => {
    const radar = createRadarFromPreset('s400', ORIGIN, 'sam-1', {
      label: 'S-400 Valley',
      mountHeightMeters: 10,
      refRangeKm: 120,
      maxInstrumentalRangeKm: 150,
    });

    // Threat flies north-south 30 km east of the radar; a 2,000 m wall sits at 12..18 km east.
    const routeCenter = destinationPoint(ORIGIN, 90, 30_000);
    const start = destinationPoint(routeCenter, 180, 15_000);
    const end = destinationPoint(routeCenter, 0, 15_000);

    const wallSampler = (pt: GeoPoint): number => {
      const distFromRadar = haversineDistanceMeters(ORIGIN, pt);
      if (distFromRadar >= 12_000 && distFromRadar <= 18_000) {
        return 2_000;
      }
      return 0;
    };

    const result = analyzeAttackPath(
      [start, end],
      [radar],
      {
        altitudeMeters: 100,
        altitudeReference: 'agl',
        rcsM2: 1.0,
        rcsPresetId: 'reference_1m2',
      },
      FAST_THREAT,
      wallSampler,
      { sampleCount: 100, rayStepMeters: 300 },
    );

    expect(result).not.toBeNull();
    if (!result) return;

    expect(result.samples.every((s) => s.state === 'undetected')).toBe(true);
    expect(result.verdict.level).toBe('evaded');
    expect(result.verdict.label).toBe('LEAKER — MASKED BY TERRAIN');
    expect(result.verdict.totalExposureSec).toBe(0);
    expect(result.verdict.totalLockSec).toBe(0);
    expect(result.verdict.firstDetectionSampleIndex).toBeNull();
    expect(result.verdict.interceptSampleIndex).toBeNull();
  });

  it('resets continuous SAM lock when a ridge re-masks the threat mid-flight', () => {
    // Radar at ORIGIN; reactionTime = 12s, missileSpeed = 1000 m/s -> at 15 km slant, required = 27s.
    // Route runs south-to-north 15 km east of radar (12 km total at 250 m/s = 48 s).
    // A 2,500 m ridge sits at 5..10 km from radar across bearings 80°..100°, masking the middle ~5.3 km (~21 s)
    // and leaving two ~13.5 s visibility windows (total lock ~27 s, but each continuous window ~13.5 s < 27 s).
    const radar = createRadarFromPreset('akash_ng', ORIGIN, 'sam-ridge', {
      label: 'Akash Ridge',
      refRangeKm: 70,
      maxInstrumentalRangeKm: 80,
      reactionTimeSec: 12,
      missileSpeedMps: 1000,
    });

    const routeCenter = destinationPoint(ORIGIN, 90, 15_000);
    const start = destinationPoint(routeCenter, 180, 6_000);
    const end = destinationPoint(routeCenter, 0, 6_000);

    const ridgeSampler = (pt: GeoPoint): number => {
      const dist = haversineDistanceMeters(ORIGIN, pt);
      if (dist >= 5_000 && dist <= 10_000) {
        const bearing = initialBearingDeg(ORIGIN, pt);
        if (bearing >= 80 && bearing <= 100) {
          return 2_500;
        }
      }
      return 0;
    };

    const result = analyzeAttackPath(
      [start, end],
      [radar],
      {
        altitudeMeters: 100,
        altitudeReference: 'agl',
        rcsM2: 1.0,
        rcsPresetId: 'reference_1m2',
      },
      FAST_THREAT,
      ridgeSampler,
      { sampleCount: 161, rayStepMeters: 250 },
    );

    expect(result).not.toBeNull();
    if (!result) return;

    // Confirm there are locked samples, separated by undetected samples, and lock resets prevent intercept.
    const lockedIndices = result.samples
      .map((s, idx) => (s.state === 'locked' ? idx : -1))
      .filter((idx) => idx >= 0);
    expect(lockedIndices.length).toBeGreaterThan(4);

    // There must be an undetected gap between first and last locked sample.
    const firstLocked = lockedIndices[0]!;
    const lastLocked = lockedIndices[lockedIndices.length - 1]!;
    const hasMaskedGap = result.samples
      .slice(firstLocked, lastLocked)
      .some((s) => s.state === 'undetected');
    expect(hasMaskedGap).toBe(true);

    // Continuous lock must be strictly shorter than cumulative lock time, preventing intercept.
    expect(result.verdict.longestContinuousLockSec).toBeLessThan(result.verdict.totalLockSec);
    expect(result.verdict.level).toBe('evaded');
    expect(result.verdict.interceptSampleIndex).toBeNull();
  });

  it('classifies lock just short of reaction + flyout threshold as MARGINAL', () => {
    // At 10 km distance, reactionTimeSec = 10s, missileSpeedMps = 1000 m/s -> required = ~20.0 s.
    // Route is 4.6 km long at 250 m/s = 18.4 s (1.6 s short of 20.0 s -> within 3.0 s marginal window).
    const radar = createRadarFromPreset('patriot_pac3', ORIGIN, 'pat-1', {
      label: 'Patriot Marginal',
      sectorEnabled: false,
      sectorWidthDeg: 360,
      refRangeKm: 100,
      maxInstrumentalRangeKm: 120,
      reactionTimeSec: 10,
      missileSpeedMps: 1000,
    });

    const routeCenter = destinationPoint(ORIGIN, 90, 10_000);
    const start = destinationPoint(routeCenter, 180, 2_300);
    const end = destinationPoint(routeCenter, 0, 2_300);

    const result = analyzeAttackPath(
      [start, end],
      [radar],
      LOW_AGL_TARGET,
      FAST_THREAT, // 250 m/s -> 4.6 km = 18.4 s
      () => 0,
      { sampleCount: 100 },
    );

    expect(result).not.toBeNull();
    if (!result) return;

    expect(result.verdict.level).toBe('marginal');
    expect(result.verdict.label).toBe('MARGINAL');
    expect(result.verdict.interceptSampleIndex).toBeNull();
    expect(result.verdict.interceptingRadarLabel).toBe('Patriot Marginal');
  });

  it('treats AWACS as detect-only (never locked) while ground SAMs trigger lock', () => {
    const awacs = createRadarFromPreset('awacs', ORIGIN, 'awacs-1', {
      label: 'E-3 AWACS',
      refRangeKm: 250,
      maxInstrumentalRangeKm: 350,
    });

    const start = destinationPoint(ORIGIN, 90, 15_000);
    const end = destinationPoint(ORIGIN, 90, 45_000);

    const result = analyzeAttackPath(
      [start, end],
      [awacs],
      LOW_AGL_TARGET,
      FAST_THREAT,
      () => 0,
      { sampleCount: 60 },
    );

    expect(result).not.toBeNull();
    if (!result) return;

    expect(result.samples.every((s) => s.state === 'detected')).toBe(true);
    expect(result.samples.some((s) => s.state === 'locked')).toBe(false);
    expect(result.verdict.level).toBe('evaded');
    expect(result.verdict.totalExposureSec).toBeGreaterThan(100);
    expect(result.verdict.totalLockSec).toBe(0);
    expect(result.verdict.firstDetectingRadarLabel).toBe('E-3 AWACS');
    expect(result.verdict.summary).toContain('zero ground SAM fire-control lock');
  });

  it('respects directional sector azimuth and ceiling limits (detected above ceiling, not locked)', () => {
    // Pantsir ceiling is 15,000 m; test a 16,000 m MSL target inside range -> detected, not locked.
    const pantsir = createRadarFromPreset('pantsir_shorad', ORIGIN, 'shorad-1', {
      refRangeKm: 25,
      maxInstrumentalRangeKm: 30,
      sectorEnabled: true,
      sectorAzimuthDeg: 90, // East only
      sectorWidthDeg: 90, // 45..135 deg
    });

    // West route: outside East sector -> completely undetected
    const westStart = destinationPoint(ORIGIN, 270, 5_000);
    const westEnd = destinationPoint(ORIGIN, 270, 15_000);
    const westRes = analyzeAttackPath(
      [westStart, westEnd],
      [pantsir],
      LOW_AGL_TARGET,
      FAST_THREAT,
      () => 0,
      { sampleCount: 40 },
    );
    expect(westRes?.samples.every((s) => s.state === 'undetected')).toBe(true);

    // East route above ceiling (16,500 m MSL > 15,000 m Pantsir ceiling) -> detected, NOT locked
    const eastStart = destinationPoint(ORIGIN, 90, 5_000);
    const eastEnd = destinationPoint(ORIGIN, 90, 15_000);
    const highTarget: TargetProfile = {
      altitudeMeters: 16_500,
      altitudeReference: 'msl',
      rcsM2: 1.0,
      rcsPresetId: 'reference_1m2',
    };
    const eastRes = analyzeAttackPath(
      [eastStart, eastEnd],
      [pantsir],
      highTarget,
      FAST_THREAT,
      () => 0,
      { sampleCount: 40 },
    );
    expect(eastRes?.samples.some((s) => s.state === 'detected')).toBe(true);
    expect(eastRes?.samples.some((s) => s.state === 'locked')).toBe(false);
    expect(eastRes?.verdict.totalLockSec).toBe(0);
  });

  it('aborts cleanly and returns null when shouldCancel triggers', () => {
    const radar = createRadarFromPreset('s400', ORIGIN, 'sam-1');
    const start = destinationPoint(ORIGIN, 270, 20_000);
    const end = destinationPoint(ORIGIN, 90, 20_000);

    const cancelled = analyzeAttackPath(
      [start, end],
      [radar],
      LOW_AGL_TARGET,
      FAST_THREAT,
      () => 0,
      {
        sampleCount: 100,
        shouldCancel: () => true,
      },
    );
    expect(cancelled).toBeNull();
  });
});
