import type { GeoPoint } from '../types/domain';
import {
  DEG_TO_RAD,
  MAX_MERCATOR_LAT,
  RAD_TO_DEG,
  TERRARIUM_OFFSET_M,
  TERRARIUM_TILE_SIZE,
  TERRARIUM_URL_TEMPLATE,
} from './constants';
import { haversineDistanceMeters } from './radarMath';

export type DemZoom = 8 | 9 | 10 | 11;

export const MAX_ROUTE_Z11_TILES = 36;

export interface TileCoord {
  readonly z: number;
  readonly x: number;
  readonly y: number;
}

export interface TileFractionalCoord {
  readonly z: number;
  readonly tileX: number;
  readonly tileY: number;
  readonly pixelX: number;
  readonly pixelY: number;
  readonly worldPixelX: number;
  readonly worldPixelY: number;
}

export interface DemTileSource {
  readonly zoom: number;
  readonly tileSize?: number;
  getTile(z: number, x: number, y: number): Float32Array | undefined;
}

export type ElevationSampler = (point: GeoPoint) => number;

function clampLat(lat: number): number {
  return Math.min(MAX_MERCATOR_LAT, Math.max(-MAX_MERCATOR_LAT, lat));
}

function wrapLng(lng: number): number {
  const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  return wrapped === 0 ? 0 : wrapped;
}

function wrapTileIndex(x: number, count: number): number {
  const wrapped = ((x % count) + count) % count;
  return wrapped === 0 ? 0 : wrapped;
}

/**
 * Decodes AWS Terrarium RGB triplet into elevation in meters.
 * Formula: elevation = (R * 256 + G + B / 256) - 32768
 */
export function decodeTerrariumRgb(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - TERRARIUM_OFFSET_M;
}

/**
 * Decodes an RGBA byte buffer representing a square Terrarium PNG tile
 * into a Float32Array of elevation values in meters.
 */
export function decodeTerrariumRgbaTile(
  rgba: Uint8ClampedArray,
  tileSize: number = TERRARIUM_TILE_SIZE,
): Float32Array {
  const pixelCount = tileSize * tileSize;
  const expectedBytes = pixelCount * 4;
  if (rgba.length < expectedBytes) {
    throw new RangeError(
      `Terrarium RGBA buffer too small: expected at least ${expectedBytes} bytes, received ${rgba.length}`,
    );
  }

  const out = new Float32Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    const offset = i * 4;
    const r = rgba[offset] ?? 128;
    const g = rgba[offset + 1] ?? 0;
    const b = rgba[offset + 2] ?? 0;
    out[i] = decodeTerrariumRgb(r, g, b);
  }
  return out;
}

/**
 * Chooses adaptive DEM zoom (z8–z10) based on the largest effective radar range.
 */
export function selectDemZoom(maxEffectiveRangeKm: number): 8 | 9 | 10 {
  if (maxEffectiveRangeKm <= 60) {
    return 10;
  }
  if (maxEffectiveRangeKm <= 180) {
    return 9;
  }
  return 8;
}

export function tileKey(z: number, x: number, y: number): string {
  return `${z}/${x}/${y}`;
}

export function terrariumTileUrl(z: number, x: number, y: number): string {
  return TERRARIUM_URL_TEMPLATE.replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y));
}

/**
 * Converts a geographic coordinate to fractional Web Mercator tile and world pixel coordinates.
 */
export function geoToTileFractional(
  point: GeoPoint,
  zoom: number,
  tileSize: number = TERRARIUM_TILE_SIZE,
): TileFractionalCoord {
  const tileCount = 2 ** zoom;
  const worldSizePx = tileCount * tileSize;
  const latClamped = clampLat(point.lat);
  const lngWrapped = wrapLng(point.lng);
  const latRad = latClamped * DEG_TO_RAD;

  const xTileFloat = ((lngWrapped + 180) / 360) * tileCount;
  const yTileFloat =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * tileCount;

  const tileX = wrapTileIndex(Math.floor(xTileFloat), tileCount);
  const tileY = Math.min(tileCount - 1, Math.max(0, Math.floor(yTileFloat)));

  const worldPixelX = ((xTileFloat * tileSize) % worldSizePx + worldSizePx) % worldSizePx;
  const worldPixelY = Math.min(
    worldSizePx - 1e-9,
    Math.max(0, yTileFloat * tileSize),
  );

  const pixelX = Math.min(tileSize - 1e-9, Math.max(0, worldPixelX - tileX * tileSize));
  const pixelY = Math.min(tileSize - 1e-9, Math.max(0, worldPixelY - tileY * tileSize));

  return {
    z: zoom,
    tileX,
    tileY,
    pixelX,
    pixelY,
    worldPixelX,
    worldPixelY,
  };
}

/**
 * Converts fractional Web Mercator tile coordinates back to a typed GeoPoint.
 */
export function tileFractionalToGeo(
  zoom: number,
  xTileFloat: number,
  yTileFloat: number,
): GeoPoint {
  const tileCount = 2 ** zoom;
  const lngRaw = (xTileFloat / tileCount) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * yTileFloat) / tileCount;
  const lat = clampLat(RAD_TO_DEG * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))));
  const lng = wrapLng(lngRaw);
  return { lat: lat === 0 ? 0 : lat, lng };
}

/**
 * Enumerates all DEM tile coordinates covering a south-west / north-east bounding box.
 */
export function getTilesForBounds(
  southWest: GeoPoint,
  northEast: GeoPoint,
  zoom: number,
): readonly TileCoord[] {
  const tileCount = 2 ** zoom;
  const swCoord = geoToTileFractional(southWest, zoom);
  const neCoord = geoToTileFractional(northEast, zoom);

  const minY = Math.min(swCoord.tileY, neCoord.tileY);
  const maxY = Math.max(swCoord.tileY, neCoord.tileY);

  const tiles: TileCoord[] = [];
  const xSpan = southWest.lng <= northEast.lng
    ? neCoord.tileX - swCoord.tileX
    : tileCount - swCoord.tileX + neCoord.tileX;

  const clampedXSpan = Math.min(tileCount - 1, Math.max(0, xSpan));
  for (let y = minY; y <= maxY; y++) {
    for (let dx = 0; dx <= clampedXSpan; dx++) {
      tiles.push({
        z: zoom,
        x: wrapTileIndex(swCoord.tileX + dx, tileCount),
        y,
      });
    }
  }
  return tiles;
}

/**
 * Performs bilinear interpolation over continuous pixel indices [0, tileSize - 1]
 * within a single decoded elevation tile.
 */
export function sampleTileBilinear(
  elevations: Float32Array,
  x: number,
  y: number,
  tileSize: number = TERRARIUM_TILE_SIZE,
): number {
  const maxIdx = tileSize - 1;
  const cx = Math.min(maxIdx, Math.max(0, x));
  const cy = Math.min(maxIdx, Math.max(0, y));

  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(maxIdx, x0 + 1);
  const y1 = Math.min(maxIdx, y0 + 1);

  const fx = cx - x0;
  const fy = cy - y0;

  const v00 = elevations[y0 * tileSize + x0] ?? 0;
  const v10 = elevations[y0 * tileSize + x1] ?? 0;
  const v01 = elevations[y1 * tileSize + x0] ?? 0;
  const v11 = elevations[y1 * tileSize + x1] ?? 0;

  const top = v00 * (1 - fx) + v10 * fx;
  const bottom = v01 * (1 - fx) + v11 * fx;
  return top * (1 - fy) + bottom * fy;
}

function readWorldPixel(
  source: DemTileSource,
  worldPxX: number,
  worldPxY: number,
  tileSize: number,
  tileCount: number,
): number {
  const maxWorldY = tileCount * tileSize - 1;
  const clampedY = Math.min(maxWorldY, Math.max(0, worldPxY));
  const worldWidth = tileCount * tileSize;
  const wrappedX = ((worldPxX % worldWidth) + worldWidth) % worldWidth;

  const tileX = Math.floor(wrappedX / tileSize);
  const tileY = Math.floor(clampedY / tileSize);
  const tile = source.getTile(source.zoom, tileX, tileY);
  if (!tile) {
    return 0;
  }

  const pxX = wrappedX - tileX * tileSize;
  const pxY = clampedY - tileY * tileSize;
  return tile[pxY * tileSize + pxX] ?? 0;
}

/**
 * Seamless multi-tile bilinear elevation sampling using pixel-center alignment.
 * Interpolates smoothly across tile boundaries and returns 0 m for missing tiles.
 */
export function sampleDemBilinear(source: DemTileSource, point: GeoPoint): number {
  const tileSize = source.tileSize ?? TERRARIUM_TILE_SIZE;
  const tileCount = 2 ** source.zoom;
  const coord = geoToTileFractional(point, source.zoom, tileSize);

  const gx = coord.worldPixelX - 0.5;
  const gy = coord.worldPixelY - 0.5;

  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;

  const v00 = readWorldPixel(source, x0, y0, tileSize, tileCount);
  const v10 = readWorldPixel(source, x0 + 1, y0, tileSize, tileCount);
  const v01 = readWorldPixel(source, x0, y0 + 1, tileSize, tileCount);
  const v11 = readWorldPixel(source, x0 + 1, y0 + 1, tileSize, tileCount);

  const top = v00 * (1 - fx) + v10 * fx;
  const bottom = v01 * (1 - fx) + v11 * fx;
  return top * (1 - fy) + bottom * fy;
}

/**
 * Wraps a DemTileSource into a pure ElevationSampler function.
 */
export function createDemElevationSampler(source: DemTileSource): ElevationSampler {
  return (point: GeoPoint): number => sampleDemBilinear(source, point);
}

/**
 * Checks whether all 4 bilinear corner texels around `point` exist in `source`.
 */
export function hasTileCoverage(source: DemTileSource, point: GeoPoint): boolean {
  const tileSize = source.tileSize ?? TERRARIUM_TILE_SIZE;
  const tileCount = 2 ** source.zoom;
  const maxWorldY = tileCount * tileSize - 1;
  const worldWidth = tileCount * tileSize;
  const coord = geoToTileFractional(point, source.zoom, tileSize);

  const x0 = Math.floor(coord.worldPixelX - 0.5);
  const y0 = Math.floor(coord.worldPixelY - 0.5);

  for (let dy = 0; dy <= 1; dy++) {
    const cy = Math.min(maxWorldY, Math.max(0, y0 + dy));
    const tileY = Math.floor(cy / tileSize);
    for (let dx = 0; dx <= 1; dx++) {
      const wx = (((x0 + dx) % worldWidth) + worldWidth) % worldWidth;
      const tileX = Math.floor(wx / tileSize);
      if (!source.getTile(source.zoom, tileX, tileY)) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Hybrid dual-zoom DEM sampler: samples high-resolution `hiResSource` (e.g. z11 ~75 m)
 * whenever all 4 bilinear corner texels are cached, and falls back seamlessly to
 * `fallbackSource` (e.g. z8–z10) in the far field.
 */
export function createHybridDemElevationSampler(
  hiResSource: DemTileSource,
  fallbackSource: DemTileSource,
): ElevationSampler {
  return (point: GeoPoint): number => {
    if (hasTileCoverage(hiResSource, point)) {
      return sampleDemBilinear(hiResSource, point);
    }
    return sampleDemBilinear(fallbackSource, point);
  };
}

/**
 * Collects unique DEM tile coordinates strictly along a 1D multi-waypoint route strip
 * (sampling every ~2 km + 1-tile neighbor margin at junctions) so high-res `z11` stays
 * bounded and never fetches bloated 2D diagonal bounding boxes.
 */
export function collect1DRouteStripTiles(
  waypoints: readonly GeoPoint[],
  zoom: number,
): readonly TileCoord[] {
  if (waypoints.length === 0) {
    return [];
  }
  const unique = new Map<string, TileCoord>();
  const addPt = (pt: GeoPoint): void => {
    const c = geoToTileFractional(pt, zoom);
    const key = tileKey(zoom, c.tileX, c.tileY);
    if (!unique.has(key)) {
      unique.set(key, { z: zoom, x: c.tileX, y: c.tileY });
    }
  };

  for (let i = 0; i < waypoints.length; i++) {
    const a = waypoints[i];
    if (!a) continue;
    addPt(a);
    const b = waypoints[i + 1];
    if (!b) continue;
    const legM = haversineDistanceMeters(a, b);
    const steps = Math.max(1, Math.ceil(legM / 2000));
    for (let s = 1; s < steps; s++) {
      const frac = s / steps;
      addPt({
        lat: a.lat + (b.lat - a.lat) * frac,
        lng: a.lng + (b.lng - a.lng) * frac,
      });
    }
  }
  return Array.from(unique.values());
}

/**
 * Selects the high-resolution zoom level for the 1D route strip:
 * prefers `z11` (~75 m) whenever the 1D strip fits within `maxZ11Tiles` (default 36),
 * falling back gracefully to `z10` (or `baseZoom`) on very long routes.
 */
export function selectRouteStripZoom(
  waypoints: readonly GeoPoint[],
  baseZoom: DemZoom,
  maxZ11Tiles: number = MAX_ROUTE_Z11_TILES,
): { readonly zoom: DemZoom; readonly tiles: readonly TileCoord[] } {
  const z11Tiles = collect1DRouteStripTiles(waypoints, 11);
  if (z11Tiles.length > 0 && z11Tiles.length <= maxZ11Tiles) {
    return { zoom: 11, tiles: z11Tiles };
  }
  if (baseZoom < 10) {
    const z10Tiles = collect1DRouteStripTiles(waypoints, 10);
    if (z10Tiles.length > 0 && z10Tiles.length <= maxZ11Tiles) {
      return { zoom: 10, tiles: z10Tiles };
    }
  }
  return { zoom: baseZoom, tiles: [] };
}
