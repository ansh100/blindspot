import type { ImageSource, GeoJSONSource, Map as MapLibreMap, MapSourceDataEvent } from 'maplibre-gl';
import { generateBrochureEnvelope } from '../physics';
import type { OverlayCorners, RadarSite } from '../types';

const VIEWSHED_SOURCE_ID = 'blindspot-viewshed-source';
const VIEWSHED_LAYER_ID = 'blindspot-viewshed-layer';
const BROCHURE_SOURCE_ID = 'blindspot-brochure-source';
const BROCHURE_LAYER_ID = 'blindspot-brochure-layer';

interface PendingViewshed {
  readonly width: number;
  readonly height: number;
  readonly bounds: OverlayCorners;
  readonly rgbaBuffer: ArrayBuffer;
}

interface PendingBrochure {
  readonly radars: readonly RadarSite[];
  readonly targetRcsM2: number;
}

interface LineFeature {
  readonly type: 'Feature';
  readonly properties: { readonly radarId: string; readonly isSector: boolean };
  readonly geometry: {
    readonly type: 'LineString';
    readonly coordinates: [number, number][];
  };
}

interface LineFeatureCollection {
  readonly type: 'FeatureCollection';
  readonly features: LineFeature[];
}

function buildBrochureGeoJson(
  radars: readonly RadarSite[],
  targetRcsM2: number,
): LineFeatureCollection {
  const features: LineFeature[] = [];
  for (const radar of radars) {
    if (!radar.enabled) {
      continue;
    }
    const envelope = generateBrochureEnvelope(radar, targetRcsM2, 128);
    if (envelope.ring.length < 2) {
      continue;
    }
    features.push({
      type: 'Feature',
      properties: {
        radarId: radar.id,
        isSector: envelope.isSector,
      },
      geometry: {
        type: 'LineString',
        coordinates: envelope.ring.map((pt) => [pt.lng, pt.lat]),
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

/**
 * Manages the MapLibre viewshed image overlay and dashed red Brochure Range rings.
 *
 * iOS Safari memory-leak protection:
 * Encodes each composited RGBA buffer to a PNG Blob Object URL on a single reusable
 * canvas and ALWAYS calls URL.revokeObjectURL() on every superseded, cancelled,
 * cleared, or destroyed URL.
 */
export class OverlayLayer {
  private readonly map: MapLibreMap;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly staleObjectUrls: string[] = [];
  private activeObjectUrl: string | null = null;
  private revokeTimer: ReturnType<typeof setTimeout> | null = null;
  private applySequence = 0;
  private styleReady = false;
  private brochureVisible = true;
  private pendingViewshed: PendingViewshed | null = null;
  private pendingBrochure: PendingBrochure | null = null;
  private destroyed = false;

  private readonly handleSourceData = (event: MapSourceDataEvent): void => {
    if (event.sourceId === VIEWSHED_SOURCE_ID && event.isSourceLoaded) {
      this.drainStaleUrls();
    }
  };

  constructor(map: MapLibreMap) {
    this.map = map;
    this.canvas = document.createElement('canvas');
    const context = this.canvas.getContext('2d');
    if (!context) {
      throw new Error('Failed to acquire 2D canvas context for viewshed overlay');
    }
    this.ctx = context;

    this.map.on('sourcedata', this.handleSourceData);

    if (this.map.isStyleLoaded()) {
      this.onStyleReady();
    } else {
      this.map.once('load', () => {
        this.onStyleReady();
      });
    }
  }

  private onStyleReady(): void {
    if (this.destroyed) {
      return;
    }
    this.styleReady = true;
    this.ensureBrochureLayer();

    if (this.pendingBrochure) {
      const next = this.pendingBrochure;
      this.pendingBrochure = null;
      this.applyBrochureGeoJson(next.radars, next.targetRcsM2);
    }

    if (this.pendingViewshed) {
      const next = this.pendingViewshed;
      this.pendingViewshed = null;
      this.updateViewshed(next.width, next.height, next.bounds, next.rgbaBuffer);
    }
  }

  private firstSymbolLayerId(): string | undefined {
    const style = this.map.getStyle();
    return style.layers.find((layer) => layer.type === 'symbol')?.id;
  }

  private ensureBrochureLayer(): void {
    if (!this.map.getSource(BROCHURE_SOURCE_ID)) {
      this.map.addSource(BROCHURE_SOURCE_ID, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }
    if (!this.map.getLayer(BROCHURE_LAYER_ID)) {
      this.map.addLayer(
        {
          id: BROCHURE_LAYER_ID,
          type: 'line',
          source: BROCHURE_SOURCE_ID,
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
            visibility: this.brochureVisible ? 'visible' : 'none',
          },
          paint: {
            'line-color': '#ef4444',
            'line-width': 1.75,
            'line-opacity': 0.85,
            'line-dasharray': [4, 3],
          },
        },
        this.firstSymbolLayerId(),
      );
    }
  }

  private ensureViewshedLayerOrder(): void {
    if (!this.map.getLayer(VIEWSHED_LAYER_ID)) {
      return;
    }
    // Keep dashed red brochure rings directly above the viewshed raster.
    const beforeId = this.map.getLayer(BROCHURE_LAYER_ID)
      ? BROCHURE_LAYER_ID
      : this.firstSymbolLayerId();
    if (beforeId) {
      this.map.moveLayer(VIEWSHED_LAYER_ID, beforeId);
    }
  }

  private scheduleRevokeDrain(): void {
    if (this.revokeTimer !== null) {
      clearTimeout(this.revokeTimer);
    }
    this.revokeTimer = setTimeout(() => {
      this.revokeTimer = null;
      this.drainStaleUrls();
    }, 450);
  }

  private drainStaleUrls(): void {
    while (this.staleObjectUrls.length > 0) {
      const oldUrl = this.staleObjectUrls.pop();
      if (oldUrl) {
        URL.revokeObjectURL(oldUrl);
      }
    }
  }

  private revokeAllUrls(): void {
    if (this.revokeTimer !== null) {
      clearTimeout(this.revokeTimer);
      this.revokeTimer = null;
    }
    if (this.activeObjectUrl) {
      URL.revokeObjectURL(this.activeObjectUrl);
      this.activeObjectUrl = null;
    }
    this.drainStaleUrls();
  }

  updateViewshed(
    width: number,
    height: number,
    bounds: OverlayCorners,
    rgbaBuffer: ArrayBuffer,
  ): void {
    if (this.destroyed) {
      return;
    }

    if (width <= 0 || height <= 0 || rgbaBuffer.byteLength === 0) {
      this.clearViewshed();
      return;
    }

    if (!this.styleReady) {
      this.pendingViewshed = { width, height, bounds, rgbaBuffer };
      return;
    }

    const seq = this.applySequence + 1;
    this.applySequence = seq;

    if (this.canvas.width !== width) {
      this.canvas.width = width;
    }
    if (this.canvas.height !== height) {
      this.canvas.height = height;
    }

    const imageData = new ImageData(new Uint8ClampedArray(rgbaBuffer), width, height);
    this.ctx.putImageData(imageData, 0, 0);

    this.canvas.toBlob((blob) => {
      if (!blob) {
        return;
      }
      const nextUrl = URL.createObjectURL(blob);
      if (this.destroyed || seq !== this.applySequence) {
        URL.revokeObjectURL(nextUrl);
        return;
      }

      const coordinates: [[number, number], [number, number], [number, number], [number, number]] = [
        [bounds[0][0], bounds[0][1]],
        [bounds[1][0], bounds[1][1]],
        [bounds[2][0], bounds[2][1]],
        [bounds[3][0], bounds[3][1]],
      ];

      const existingSource = this.map.getSource<ImageSource>(VIEWSHED_SOURCE_ID);
      if (this.activeObjectUrl) {
        this.staleObjectUrls.push(this.activeObjectUrl);
      }
      this.activeObjectUrl = nextUrl;

      if (existingSource) {
        existingSource.updateImage({ url: nextUrl, coordinates });
      } else {
        this.map.addSource(VIEWSHED_SOURCE_ID, {
          type: 'image',
          url: nextUrl,
          coordinates,
        });
        this.map.addLayer(
          {
            id: VIEWSHED_LAYER_ID,
            type: 'raster',
            source: VIEWSHED_SOURCE_ID,
            paint: {
              'raster-opacity': 0.72,
              'raster-fade-duration': 0,
              'raster-resampling': 'linear',
            },
          },
          this.map.getLayer(BROCHURE_LAYER_ID)
            ? BROCHURE_LAYER_ID
            : this.firstSymbolLayerId(),
        );
        this.ensureViewshedLayerOrder();
      }

      this.scheduleRevokeDrain();
    }, 'image/png');
  }

  clearViewshed(): void {
    this.applySequence += 1;
    this.pendingViewshed = null;
    if (this.styleReady) {
      if (this.map.getLayer(VIEWSHED_LAYER_ID)) {
        this.map.removeLayer(VIEWSHED_LAYER_ID);
      }
      if (this.map.getSource(VIEWSHED_SOURCE_ID)) {
        this.map.removeSource(VIEWSHED_SOURCE_ID);
      }
    }
    this.revokeAllUrls();
  }

  updateBrochureRings(radars: readonly RadarSite[], targetRcsM2: number): void {
    if (this.destroyed) {
      return;
    }
    if (!this.styleReady) {
      this.pendingBrochure = { radars, targetRcsM2 };
      return;
    }
    this.applyBrochureGeoJson(radars, targetRcsM2);
  }

  private applyBrochureGeoJson(radars: readonly RadarSite[], targetRcsM2: number): void {
    this.ensureBrochureLayer();
    const source = this.map.getSource<GeoJSONSource>(BROCHURE_SOURCE_ID);
    if (!source) {
      return;
    }
    source.setData(buildBrochureGeoJson(radars, targetRcsM2));
  }

  setBrochureVisible(visible: boolean): void {
    this.brochureVisible = visible;
    if (!this.styleReady || !this.map.getLayer(BROCHURE_LAYER_ID)) {
      return;
    }
    this.map.setLayoutProperty(
      BROCHURE_LAYER_ID,
      'visibility',
      visible ? 'visible' : 'none',
    );
  }

  destroy(): void {
    this.destroyed = true;
    this.map.off('sourcedata', this.handleSourceData);
    this.pendingViewshed = null;
    this.pendingBrochure = null;
    this.revokeAllUrls();
  }
}
