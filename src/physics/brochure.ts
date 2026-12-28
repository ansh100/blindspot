import type { ViewshedStats } from '../types/analysis';
import type {
  AtmospherePreset,
  GeoPoint,
  RadarSite,
  TargetProfile,
  ThreatProfile,
} from '../types/domain';
import {
  destinationPoint,
  effectiveRangeKmForRcs,
  effectiveStaticRadarRangeKm,
  getAtmosphereParams,
  normalizeDegrees,
} from './radarMath';

export interface BrochureRangeOptions {
  readonly target?: TargetProfile;
  readonly atmosphere?: AtmospherePreset;
  readonly threat?: ThreatProfile;
}

export interface BrochureEnvelope {
  readonly radarId: string;
  readonly effectiveRangeKm: number;
  readonly isSector: boolean;
  readonly ring: readonly GeoPoint[];
}

export interface UndergroundMslHint {
  readonly triggered: boolean;
  readonly minSiteGroundElevM: number | null;
  readonly targetAltitudeMsl: number;
  readonly reason: 'zero_coverage' | 'below_terrain' | null;
}

function resolveBrochureRangeKm(
  radar: RadarSite,
  targetRcsM2: number,
  options?: BrochureRangeOptions,
): number {
  if (options?.target) {
    return effectiveStaticRadarRangeKm(
      radar,
      options.target,
      options.atmosphere ?? 'standard',
      options.threat,
    );
  }
  const baseKm = effectiveRangeKmForRcs(
    radar.refRangeKm,
    targetRcsM2,
    radar.maxInstrumentalRangeKm,
  );
  const rainFactor = getAtmosphereParams(options?.atmosphere ?? 'standard').bandRangeFactor[
    radar.radarBand
  ];
  return baseKm * rainFactor;
}

/**
 * Generates a closed GeoPoint ring representing the flat-Earth theoretical
 * "Brochure Circle" (or directional sector wedge) for a radar site at a given target RCS.
 */
export function generateBrochureEnvelope(
  radar: RadarSite,
  targetRcsM2: number,
  segments = 128,
  options?: BrochureRangeOptions,
): BrochureEnvelope {
  const effectiveRangeKm = resolveBrochureRangeKm(radar, targetRcsM2, options);
  const rangeMeters = effectiveRangeKm * 1000;
  const isSector = radar.sectorEnabled && radar.sectorWidthDeg < 360;

  if (effectiveRangeKm <= 0) {
    return {
      radarId: radar.id,
      effectiveRangeKm: 0,
      isSector,
      ring: [],
    };
  }

  const safeSegments = Math.max(8, Math.floor(segments));
  const ring: GeoPoint[] = [];

  if (isSector) {
    const halfWidth = Math.max(0.5, radar.sectorWidthDeg / 2);
    const startBearing = normalizeDegrees(radar.sectorAzimuthDeg - halfWidth);
    const arcSegments = Math.max(4, Math.round((radar.sectorWidthDeg / 360) * safeSegments));

    ring.push(radar.position);
    for (let i = 0; i <= arcSegments; i++) {
      const bearing = normalizeDegrees(startBearing + (i / arcSegments) * radar.sectorWidthDeg);
      ring.push(destinationPoint(radar.position, bearing, rangeMeters));
    }
    ring.push(radar.position);
  } else {
    for (let i = 0; i <= safeSegments; i++) {
      const bearing = i === safeSegments ? 0 : (i / safeSegments) * 360;
      ring.push(destinationPoint(radar.position, bearing, rangeMeters));
    }
  }

  return {
    radarId: radar.id,
    effectiveRangeKm,
    isSector,
    ring,
  };
}

/**
 * Computes the single-radar theoretical flat-Earth brochure area in km²
 * accounting for RCS range scaling and optional directional sector clipping.
 */
export function theoreticalRadarBrochureAreaKm2(
  radar: RadarSite,
  targetRcsM2: number,
  options?: BrochureRangeOptions,
): number {
  const rangeKm = resolveBrochureRangeKm(radar, targetRcsM2, options);
  if (rangeKm <= 0) {
    return 0;
  }
  const fullArea = Math.PI * rangeKm * rangeKm;
  if (radar.sectorEnabled && radar.sectorWidthDeg < 360) {
    const widthClamped = Math.min(360, Math.max(0, radar.sectorWidthDeg));
    return fullArea * (widthClamped / 360);
  }
  return fullArea;
}

/**
 * Computes true terrain-masked coverage as a clamped percentage [0, 100]
 * of the theoretical flat-Earth brochure area.
 */
export function computeCoverageVsBrochurePct(
  coverageAreaKm2: number,
  brochureAreaKm2: number,
): number {
  if (
    !Number.isFinite(coverageAreaKm2) ||
    !Number.isFinite(brochureAreaKm2) ||
    coverageAreaKm2 <= 0 ||
    brochureAreaKm2 <= 0
  ) {
    return 0;
  }
  const pct = (coverageAreaKm2 / brochureAreaKm2) * 100;
  return Math.min(100, Math.max(0, pct));
}

/**
 * Detects when Target Mode = MSL places the target underground relative to
 * enabled ground-mounted radars or yields zero terrain-masked coverage.
 */
export function evaluateUndergroundMslHint(
  target: TargetProfile,
  radars: readonly RadarSite[],
  stats: ViewshedStats | null,
): UndergroundMslHint {
  if (target.altitudeReference !== 'msl' || stats === null) {
    return {
      triggered: false,
      minSiteGroundElevM: null,
      targetAltitudeMsl: target.altitudeMeters,
      reason: null,
    };
  }

  const enabledRadars = radars.filter((r) => r.enabled);
  if (enabledRadars.length === 0) {
    return {
      triggered: false,
      minSiteGroundElevM: null,
      targetAltitudeMsl: target.altitudeMeters,
      reason: null,
    };
  }

  let minGroundElev: number | null = null;
  for (const radar of enabledRadars) {
    if (radar.mountReference !== 'agl') {
      continue;
    }
    const elev = stats.siteGroundElevationsM[radar.id];
    if (elev !== undefined && Number.isFinite(elev)) {
      if (minGroundElev === null || elev < minGroundElev) {
        minGroundElev = elev;
      }
    }
  }

  if (minGroundElev !== null && target.altitudeMeters <= minGroundElev) {
    return {
      triggered: true,
      minSiteGroundElevM: minGroundElev,
      targetAltitudeMsl: target.altitudeMeters,
      reason: 'below_terrain',
    };
  }

  if (stats.coverageAreaKm2 <= 0) {
    return {
      triggered: true,
      minSiteGroundElevM: minGroundElev,
      targetAltitudeMsl: target.altitudeMeters,
      reason: 'zero_coverage',
    };
  }

  return {
    triggered: false,
    minSiteGroundElevM: minGroundElev,
    targetAltitudeMsl: target.altitudeMeters,
    reason: null,
  };
}
