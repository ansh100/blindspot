import type {
  AtmospherePreset,
  GeoPoint,
  RadarSite,
  StandoffJammer,
  TargetProfile,
  ThreatProfile,
} from '../types/domain';
import { DEG_TO_RAD, EARTH_RADIUS_M } from './constants';
import {
  computeSpjRangeFactor,
  evaluateJammerOnRadar,
  jammerRangeFactorForAzimuth,
} from './ewMath';
import {
  computeKnifeEdgeRangeFactor,
  destinationPoint,
  effectiveStaticRadarRangeKm,
  elevationAngleRad,
  geoToMercatorNormalized,
  getAtmosphereParams,
  haversineDistanceMeters,
  initialBearingDeg,
  isAzimuthInSector,
  isWithinElevationCone,
  mercatorNormalizedToGeo,
  radarAltitudeMsl,
  targetAltitudeMsl,
} from './radarMath';
import { resolveEffectiveBmdViewshedAltMsl } from './ballisticProfile';
import { computeCoverageVsBrochurePct } from './brochure';
import { isCuasSoftKillBattery } from './cuasMath';
import type { ElevationSampler } from './terrarium';

export interface RgbaColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

export const VIEWSHED_COLORS: Readonly<{
  readonly blindSpot: RgbaColor;
  readonly single: RgbaColor;
  readonly dual: RgbaColor;
  readonly multi: RgbaColor;
}> = {
  blindSpot: { r: 0, g: 0, b: 0, a: 0 },
  single: { r: 16, g: 185, b: 129, a: 128 },
  dual: { r: 34, g: 211, b: 238, a: 158 },
  multi: { r: 245, g: 158, b: 11, a: 178 },
};

export function colorForCoverageCount(count: number): RgbaColor {
  if (count <= 0) {
    return VIEWSHED_COLORS.blindSpot;
  }
  if (count === 1) {
    return VIEWSHED_COLORS.single;
  }
  if (count === 2) {
    return VIEWSHED_COLORS.dual;
  }
  return VIEWSHED_COLORS.multi;
}

export interface PolarViewshedOptions {
  readonly numRays?: number;
  readonly numSteps?: number;
  readonly atmosphere?: AtmospherePreset;
  readonly threat?: ThreatProfile;
  readonly standoffJammer?: StandoffJammer | null;
  readonly selfProtectionJamming?: boolean;
  readonly shouldCancel?: () => boolean;
}

export interface RadarPolarViewshed {
  readonly radarId: string;
  readonly center: GeoPoint;
  readonly groundElevationM: number;
  readonly radarAltitudeMsl: number;
  readonly effectiveRangeKm: number;
  readonly effectiveRangeM: number;
  readonly numRays: number;
  readonly numSteps: number;
  readonly stepMeters: number;
  readonly minLat: number;
  readonly maxLat: number;
  readonly minLng: number;
  readonly maxLng: number;
  readonly sectorEnabled: boolean;
  readonly sectorWidthDeg: number;
  readonly sectorAzimuthDeg: number;
  readonly visibility: Uint8Array;
}

export interface OverlayBounds {
  readonly northWest: GeoPoint;
  readonly northEast: GeoPoint;
  readonly southEast: GeoPoint;
  readonly southWest: GeoPoint;
  readonly minMercX: number;
  readonly maxMercX: number;
  readonly minMercY: number;
  readonly maxMercY: number;
}

export interface CompositeViewshedResult {
  readonly width: number;
  readonly height: number;
  readonly bounds: OverlayBounds | null;
  readonly coverageCounts: Uint8Array;
  readonly rgba: Uint8ClampedArray;
  readonly coverageAreaKm2: number;
  readonly overlapAreaKm2: number;
  readonly brochureAreaKm2: number;
  readonly coverageVsBrochurePct: number;
}

const DEFAULT_NUM_RAYS = 360;
const DEFAULT_NUM_STEPS = 240;
const EARTH_CIRCUMFERENCE_KM = (2 * Math.PI * EARTH_RADIUS_M) / 1000;

/**
 * Computes a 360-degree (or sector-clipped) polar viewshed mask for one radar site.
 * Uses 4/3-Earth curvature drop and tracks the maximum intervening terrain elevation angle
 * along each ray, supporting both AGL and MSL radar mounts and target altitudes.
 * Returns `null` if cancelled mid-raycast.
 */
export function computeRadarPolarViewshed(
  radar: RadarSite,
  target: TargetProfile,
  sampleElevation: ElevationSampler,
  options?: PolarViewshedOptions,
): RadarPolarViewshed | null {
  const numRays = Math.max(1, Math.floor(options?.numRays ?? DEFAULT_NUM_RAYS));
  const numSteps = Math.max(1, Math.floor(options?.numSteps ?? DEFAULT_NUM_STEPS));
  const atmosphere = options?.atmosphere ?? 'standard';
  const atm = getAtmosphereParams(atmosphere);
  const shouldCancel = options?.shouldCancel;

  const groundElevationM = sampleElevation(radar.position);
  const antennaAltMsl = radarAltitudeMsl(radar, groundElevationM);
  const effectiveRangeKm = effectiveStaticRadarRangeKm(
    radar,
    target,
    atmosphere,
    options?.threat,
  );
  const effectiveRangeM = effectiveRangeKm * 1000;
  const stepMeters = effectiveRangeM > 0 ? effectiveRangeM / numSteps : 0;

  let minLat = radar.position.lat;
  let maxLat = radar.position.lat;
  let minLng = radar.position.lng;
  let maxLng = radar.position.lng;

  if (effectiveRangeM > 0) {
    for (let i = 0; i < 8; i++) {
      const probe = destinationPoint(radar.position, i * 45, effectiveRangeM);
      if (probe.lat < minLat) minLat = probe.lat;
      if (probe.lat > maxLat) maxLat = probe.lat;
      if (probe.lng < minLng) minLng = probe.lng;
      if (probe.lng > maxLng) maxLng = probe.lng;
    }
    const latMargin = (maxLat - minLat) * 0.01;
    const lngMargin = (maxLng - minLng) * 0.01;
    minLat -= latMargin;
    maxLat += latMargin;
    minLng -= lngMargin;
    maxLng += lngMargin;
  }

  const visibility = new Uint8Array(numRays * numSteps);

  const bmdViewshedAlt = resolveEffectiveBmdViewshedAltMsl(radar, target, options?.threat);
  const effectiveTarget: TargetProfile =
    typeof bmdViewshedAlt === 'number'
      ? {
          ...target,
          altitudeMeters: bmdViewshedAlt,
          altitudeReference: 'msl',
        }
      : target;

  const cuasDisabledForThreat =
    isCuasSoftKillBattery(radar) &&
    options?.threat !== undefined &&
    options.threat.id !== 'owa_drone' &&
    options.threat.id !== 'cruise_missile';

  const radarOperational =
    radar.enabled &&
    effectiveRangeM > 0 &&
    bmdViewshedAlt !== null &&
    !cuasDisabledForThreat &&
    !(radar.mountReference === 'msl' && antennaAltMsl <= groundElevationM);

  if (!radarOperational) {
    return {
      radarId: radar.id,
      center: radar.position,
      groundElevationM,
      radarAltitudeMsl: antennaAltMsl,
      effectiveRangeKm,
      effectiveRangeM,
      numRays,
      numSteps,
      stepMeters,
      minLat,
      maxLat,
      minLng,
      maxLng,
      sectorEnabled: radar.sectorEnabled,
      sectorWidthDeg: radar.sectorWidthDeg,
      sectorAzimuthDeg: radar.sectorAzimuthDeg,
      visibility,
    };
  }

  const jamProfile = evaluateJammerOnRadar(
    radar,
    antennaAltMsl,
    options?.standoffJammer,
    sampleElevation,
    atm.effectiveEarthRadiusM,
  );
  const spjFactor = computeSpjRangeFactor(
    options?.threat,
    radar.radarBand,
    options?.selfProtectionJamming ?? false,
  );

  for (let rayIdx = 0; rayIdx < numRays; rayIdx++) {
    if (shouldCancel && rayIdx % 30 === 0 && shouldCancel()) {
      return null;
    }

    const azimuthDeg = (rayIdx / numRays) * 360;
    if (
      !isAzimuthInSector(
        azimuthDeg,
        radar.sectorAzimuthDeg,
        radar.sectorWidthDeg,
        radar.sectorEnabled,
      )
    ) {
      continue;
    }

    const rayEwFactor = jammerRangeFactorForAzimuth(jamProfile, azimuthDeg) * spjFactor;
    const rayEffectiveRangeM = effectiveRangeM * rayEwFactor;
    let maxElevationAngle = Number.NEGATIVE_INFINITY;
    let maxObstacleDistM = 0;
    const rayOffset = rayIdx * numSteps;

    for (let stepIdx = 0; stepIdx < numSteps; stepIdx++) {
      const distanceM = (stepIdx + 1) * stepMeters;
      if (distanceM > rayEffectiveRangeM) {
        break;
      }
      const samplePt = destinationPoint(radar.position, azimuthDeg, distanceM);
      const terrainM = sampleElevation(samplePt);
      const tgtMsl = targetAltitudeMsl(effectiveTarget, terrainM);

      const terrainAngle = elevationAngleRad(
        terrainM,
        antennaAltMsl,
        distanceM,
        atm.effectiveEarthRadiusM,
      );
      const targetAngle = elevationAngleRad(
        tgtMsl,
        antennaAltMsl,
        distanceM,
        atm.effectiveEarthRadiusM,
      );
      const inCone = isWithinElevationCone(
        tgtMsl,
        antennaAltMsl,
        distanceM,
        radar.maxElevationDeg,
        atm.effectiveEarthRadiusM,
      );

      if (tgtMsl > terrainM && inCone) {
        if (targetAngle > maxElevationAngle) {
          visibility[rayOffset + stepIdx] = 1;
        } else if (maxObstacleDistM > 1) {
          const d2 = distanceM - maxObstacleDistM;
          if (d2 > 1) {
            const excessM =
              (Math.tan(maxElevationAngle) - Math.tan(targetAngle)) * maxObstacleDistM;
            const fDiff = computeKnifeEdgeRangeFactor(
              excessM,
              maxObstacleDistM,
              d2,
              radar.radarBand,
            );
            if (fDiff > 0 && distanceM <= rayEffectiveRangeM * fDiff) {
              visibility[rayOffset + stepIdx] = 1;
            }
          }
        }
      }

      if (terrainAngle > maxElevationAngle) {
        maxElevationAngle = terrainAngle;
        maxObstacleDistM = distanceM;
      }
    }
  }

  return {
    radarId: radar.id,
    center: radar.position,
    groundElevationM,
    radarAltitudeMsl: antennaAltMsl,
    effectiveRangeKm,
    effectiveRangeM,
    numRays,
    numSteps,
    stepMeters,
    minLat,
    maxLat,
    minLng,
    maxLng,
    sectorEnabled: radar.sectorEnabled,
    sectorWidthDeg: radar.sectorWidthDeg,
    sectorAzimuthDeg: radar.sectorAzimuthDeg,
    visibility,
  };
}

/**
 * Evaluates a geographic point against a polar viewshed mask in one pass:
 * - 0: outside theoretical brochure envelope
 * - 1: inside brochure envelope, terrain/horizon-masked
 * - 2: inside brochure envelope and visible
 */
function evaluatePolarPoint(polar: RadarPolarViewshed, point: GeoPoint): 0 | 1 | 2 {
  if (polar.effectiveRangeM <= 0 || polar.stepMeters <= 0) {
    return 0;
  }
  if (
    point.lat < polar.minLat ||
    point.lat > polar.maxLat ||
    point.lng < polar.minLng ||
    point.lng > polar.maxLng
  ) {
    return 0;
  }

  const distM = haversineDistanceMeters(polar.center, point);
  if (distM > polar.effectiveRangeM) {
    return 0;
  }

  const bearing = initialBearingDeg(polar.center, point);
  const inSector = isAzimuthInSector(
    bearing,
    polar.sectorAzimuthDeg,
    polar.sectorWidthDeg,
    polar.sectorEnabled,
  );
  if (!inSector) {
    return 0;
  }

  const rayIdx = Math.round((bearing / 360) * polar.numRays) % polar.numRays;
  const stepIdx = Math.min(
    polar.numSteps - 1,
    Math.max(0, Math.floor(distM / polar.stepMeters)),
  );
  return (polar.visibility[rayIdx * polar.numSteps + stepIdx] ?? 0) === 1 ? 2 : 1;
}

/**
 * Queries whether a geographic point is visible in a precomputed polar viewshed mask.
 */
export function samplePolarViewshed(polar: RadarPolarViewshed, point: GeoPoint): 0 | 1 {
  return evaluatePolarPoint(polar, point) === 2 ? 1 : 0;
}

/**
 * Computes the union bounding box in normalized Web Mercator space for active polar viewsheds,
 * padded by 2% so outer radar arcs never clip against overlay edges.
 */
export function computeUnionOverlayBounds(
  polars: readonly RadarPolarViewshed[],
): OverlayBounds | null {
  const active = polars.filter((p) => p.effectiveRangeM > 0);
  if (active.length === 0) {
    return null;
  }

  let minMercX = Number.POSITIVE_INFINITY;
  let maxMercX = Number.NEGATIVE_INFINITY;
  let minMercY = Number.POSITIVE_INFINITY;
  let maxMercY = Number.NEGATIVE_INFINITY;

  for (const polar of active) {
    const corners: readonly GeoPoint[] = [
      { lat: polar.maxLat, lng: polar.minLng },
      { lat: polar.maxLat, lng: polar.maxLng },
      { lat: polar.minLat, lng: polar.minLng },
      { lat: polar.minLat, lng: polar.maxLng },
    ];
    for (const corner of corners) {
      const m = geoToMercatorNormalized(corner);
      if (m.x < minMercX) minMercX = m.x;
      if (m.x > maxMercX) maxMercX = m.x;
      if (m.y < minMercY) minMercY = m.y;
      if (m.y > maxMercY) maxMercY = m.y;
    }
  }

  if (
    !Number.isFinite(minMercX) ||
    !Number.isFinite(maxMercX) ||
    !Number.isFinite(minMercY) ||
    !Number.isFinite(maxMercY)
  ) {
    return null;
  }

  const spanX = Math.max(1e-6, maxMercX - minMercX);
  const spanY = Math.max(1e-6, maxMercY - minMercY);
  const padX = spanX * 0.02;
  const padY = spanY * 0.02;

  const paddedMinX = Math.max(0, minMercX - padX);
  const paddedMaxX = Math.min(1, maxMercX + padX);
  const paddedMinY = Math.max(0, minMercY - padY);
  const paddedMaxY = Math.min(1, maxMercY + padY);

  return {
    northWest: mercatorNormalizedToGeo({ x: paddedMinX, y: paddedMinY }),
    northEast: mercatorNormalizedToGeo({ x: paddedMaxX, y: paddedMinY }),
    southEast: mercatorNormalizedToGeo({ x: paddedMaxX, y: paddedMaxY }),
    southWest: mercatorNormalizedToGeo({ x: paddedMinX, y: paddedMaxY }),
    minMercX: paddedMinX,
    maxMercX: paddedMaxX,
    minMercY: paddedMinY,
    maxMercY: paddedMaxY,
  };
}

/**
 * Composites multiple polar viewshed masks onto a Web Mercator-aligned RGBA buffer
 * so terrain shadows line up pixel-for-pixel with map elevation features.
 * Returns `null` if cancelled mid-composite.
 */
export function compositeViewsheds(
  polars: readonly RadarPolarViewshed[],
  maxDimension = 512,
  shouldCancel?: () => boolean,
): CompositeViewshedResult | null {
  const bounds = computeUnionOverlayBounds(polars);
  if (!bounds) {
    return {
      width: 0,
      height: 0,
      bounds: null,
      coverageCounts: new Uint8Array(0),
      rgba: new Uint8ClampedArray(0),
      coverageAreaKm2: 0,
      overlapAreaKm2: 0,
      brochureAreaKm2: 0,
      coverageVsBrochurePct: 0,
    };
  }

  const spanX = Math.max(1e-9, bounds.maxMercX - bounds.minMercX);
  const spanY = Math.max(1e-9, bounds.maxMercY - bounds.minMercY);
  const clampedMax = Math.max(16, Math.floor(maxDimension));

  const width =
    spanX >= spanY
      ? clampedMax
      : Math.max(16, Math.round((spanX / spanY) * clampedMax));
  const height =
    spanY >= spanX
      ? clampedMax
      : Math.max(16, Math.round((spanY / spanX) * clampedMax));

  const pixelCount = width * height;
  const coverageCounts = new Uint8Array(pixelCount);
  const rgba = new Uint8ClampedArray(pixelCount * 4);

  const dMercX = spanX / width;
  const dMercY = spanY / height;

  let coverageAreaKm2 = 0;
  let overlapAreaKm2 = 0;
  let brochureAreaKm2 = 0;

  for (let row = 0; row < height; row++) {
    if (shouldCancel && row % 32 === 0 && shouldCancel()) {
      return null;
    }

    const mercY = bounds.minMercY + (row + 0.5) * dMercY;
    const rowGeo = mercatorNormalizedToGeo({ x: bounds.minMercX, y: mercY });
    const cosLat = Math.cos(rowGeo.lat * DEG_TO_RAD);
    const cellWidthKm = dMercX * EARTH_CIRCUMFERENCE_KM * cosLat;
    const cellHeightKm = dMercY * EARTH_CIRCUMFERENCE_KM * cosLat;
    const cellAreaKm2 = cellWidthKm * cellHeightKm;

    const rowIdxOffset = row * width;

    for (let col = 0; col < width; col++) {
      const mercX = bounds.minMercX + (col + 0.5) * dMercX;
      const point = mercatorNormalizedToGeo({ x: mercX, y: mercY });

      let count = 0;
      let inAnyBrochure = false;
      for (let i = 0; i < polars.length; i++) {
        const polar = polars[i];
        if (!polar) continue;
        const evalResult = evaluatePolarPoint(polar, point);
        if (evalResult >= 1) {
          inAnyBrochure = true;
          if (evalResult === 2) {
            count += 1;
          }
        }
      }

      if (inAnyBrochure) {
        brochureAreaKm2 += cellAreaKm2;
      }

      const idx = rowIdxOffset + col;
      coverageCounts[idx] = Math.min(255, count);

      if (count > 0) {
        coverageAreaKm2 += cellAreaKm2;
        if (count >= 2) {
          overlapAreaKm2 += cellAreaKm2;
        }
        const color = colorForCoverageCount(count);
        const rgbaOffset = idx * 4;
        rgba[rgbaOffset] = color.r;
        rgba[rgbaOffset + 1] = color.g;
        rgba[rgbaOffset + 2] = color.b;
        rgba[rgbaOffset + 3] = color.a;
      }
    }
  }

  return {
    width,
    height,
    bounds,
    coverageCounts,
    rgba,
    coverageAreaKm2,
    overlapAreaKm2,
    brochureAreaKm2,
    coverageVsBrochurePct: computeCoverageVsBrochurePct(coverageAreaKm2, brochureAreaKm2),
  };
}
