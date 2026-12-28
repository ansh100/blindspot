import type { GeoPoint, RadarSite } from '../types/domain';
import { destinationPoint, effectiveRangeKmForRcs, normalizeDegrees } from './radarMath';

export interface BrochureEnvelope {
  readonly radarId: string;
  readonly effectiveRangeKm: number;
  readonly isSector: boolean;
  readonly ring: readonly GeoPoint[];
}

/**
 * Generates a closed GeoPoint ring representing the flat-Earth theoretical
 * "Brochure Circle" (or directional sector wedge) for a radar site at a given target RCS.
 */
export function generateBrochureEnvelope(
  radar: RadarSite,
  targetRcsM2: number,
  segments = 128,
): BrochureEnvelope {
  const effectiveRangeKm = effectiveRangeKmForRcs(
    radar.refRangeKm,
    targetRcsM2,
    radar.maxInstrumentalRangeKm,
  );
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
