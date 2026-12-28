import { describe, expect, it } from 'vitest';
import {
  createDemElevationSampler,
  decodeTerrariumRgb,
  decodeTerrariumRgbaTile,
  type DemTileSource,
  geoToTileFractional,
  getTilesForBounds,
  sampleDemBilinear,
  sampleTileBilinear,
  selectDemZoom,
  terrariumTileUrl,
  tileFractionalToGeo,
  tileKey,
} from '../../physics';

describe('Terrarium RGB decoding', () => {
  it('decodes known reference elevations accurately', () => {
    expect(decodeTerrariumRgb(128, 0, 0)).toBe(0); // Sea level
    expect(decodeTerrariumRgb(128, 100, 0)).toBe(100);
    expect(decodeTerrariumRgb(128, 0, 128)).toBe(0.5); // Fractional blue byte
    expect(decodeTerrariumRgb(162, 144, 0)).toBe(8848); // Mt. Everest approx
    expect(decodeTerrariumRgb(126, 98, 0)).toBe(-414); // Dead Sea approx
    expect(decodeTerrariumRgb(0, 0, 0)).toBe(-32768);
    expect(decodeTerrariumRgb(255, 255, 255)).toBeCloseTo(32767.99609375, 6);
  });

  it('decodes an RGBA buffer tile into Float32Array elevations', () => {
    const rgba = new Uint8ClampedArray([
      128, 0, 0, 255, // 0 m
      128, 50, 128, 255, // 50.5 m
      127, 246, 0, 255, // -10 m
      162, 144, 0, 255, // 8848 m
    ]);
    const decoded = decodeTerrariumRgbaTile(rgba, 2);
    expect(decoded).toBeInstanceOf(Float32Array);
    expect(decoded.length).toBe(4);
    expect(decoded[0]).toBe(0);
    expect(decoded[1]).toBe(50.5);
    expect(decoded[2]).toBe(-10);
    expect(decoded[3]).toBe(8848);
  });

  it('throws RangeError when RGBA buffer is undersized', () => {
    const rgba = new Uint8ClampedArray(8);
    expect(() => decodeTerrariumRgbaTile(rgba, 2)).toThrow(RangeError);
  });
});

describe('DEM zoom selection and tile coordinates', () => {
  it('selects adaptive DEM zoom z8–z10 from max effective range', () => {
    expect(selectDemZoom(25)).toBe(10);
    expect(selectDemZoom(60)).toBe(10);
    expect(selectDemZoom(60.1)).toBe(9);
    expect(selectDemZoom(180)).toBe(9);
    expect(selectDemZoom(180.1)).toBe(8);
    expect(selectDemZoom(400)).toBe(8);
  });

  it('formats tile keys and AWS Terrarium URLs', () => {
    expect(tileKey(9, 367, 204)).toBe('9/367/204');
    expect(terrariumTileUrl(9, 367, 204)).toBe(
      'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/9/367/204.png',
    );
  });

  it('round-trips geoToTileFractional and tileFractionalToGeo accurately', () => {
    const point = { lat: 34.135, lng: 77.545 }; // Leh / Ladakh
    const frac = geoToTileFractional(point, 9, 256);
    const roundTrip = tileFractionalToGeo(9, frac.worldPixelX / 256, frac.worldPixelY / 256);
    expect(roundTrip.lat).toBeCloseTo(point.lat, 5);
    expect(roundTrip.lng).toBeCloseTo(point.lng, 5);
  });

  it('enumerates all tiles intersecting geographic bounds', () => {
    const sw = { lat: 33.5, lng: 77.0 };
    const ne = { lat: 34.5, lng: 79.5 };
    const tiles = getTilesForBounds(sw, ne, 8);
    expect(tiles.length).toBeGreaterThanOrEqual(4);
    for (const tile of tiles) {
      expect(tile.z).toBe(8);
      expect(tile.x).toBeGreaterThanOrEqual(0);
      expect(tile.x).toBeLessThan(256);
      expect(tile.y).toBeGreaterThanOrEqual(0);
      expect(tile.y).toBeLessThan(256);
    }
  });
});

describe('bilinear elevation interpolation', () => {
  it('interpolates smoothly without stair-stepping on a 2x2 grid', () => {
    const grid = new Float32Array([
      100, 200,
      300, 400,
    ]);
    expect(sampleTileBilinear(grid, 0, 0, 2)).toBe(100);
    expect(sampleTileBilinear(grid, 1, 0, 2)).toBe(200);
    expect(sampleTileBilinear(grid, 0.5, 0, 2)).toBe(150);
    expect(sampleTileBilinear(grid, 0, 0.5, 2)).toBe(200);
    expect(sampleTileBilinear(grid, 0.5, 0.5, 2)).toBe(250);
    expect(sampleTileBilinear(grid, 0.25, 0.75, 2)).toBe(275);
    // Clamps outside bounds safely
    expect(sampleTileBilinear(grid, -5, -5, 2)).toBe(100);
    expect(sampleTileBilinear(grid, 10, 10, 2)).toBe(400);
  });

  it('interpolates seamlessly across adjacent tile boundaries', () => {
    const tileSize = 4;
    const zoom = 1; // 2x2 world tiles
    const leftTile = new Float32Array(tileSize * tileSize).fill(100);
    const rightTile = new Float32Array(tileSize * tileSize).fill(300);
    const map = new Map<string, Float32Array>([
      [tileKey(zoom, 0, 0), leftTile],
      [tileKey(zoom, 1, 0), rightTile],
    ]);

    const source: DemTileSource = {
      zoom,
      tileSize,
      getTile: (z, x, y) => map.get(tileKey(z, x, y)),
    };

    // Exact seam between tile x=0 and tile x=1 at longitude 0°
    const seamPoint = tileFractionalToGeo(zoom, 1.0, 0.5);
    expect(sampleDemBilinear(source, seamPoint)).toBeCloseTo(200, 3);

    // Quarter pixel into right tile should smoothly approach 300 m
    const slightlyRight = tileFractionalToGeo(zoom, 1.0 + 0.25 / tileSize, 0.5);
    const sampler = createDemElevationSampler(source);
    expect(sampler(slightlyRight)).toBeCloseTo(250, 2);

    // Missing tile falls back gracefully to 0 m
    const missingPoint = tileFractionalToGeo(zoom, 0.5, 1.5);
    expect(sampler(missingPoint)).toBe(0);
  });
});
