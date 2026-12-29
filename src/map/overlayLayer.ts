import type { GeoJSONSource, ImageSource, Map as MapLibreMap, MapSourceDataEvent } from 'maplibre-gl';
import {
  type BrochureRangeOptions,
  destinationPoint,
  effectiveStaticRadarRangeKm,
  evaluateIaccsConnectivity,
  generateBrochureEnvelope,
} from '../physics';
import type {
  AtmospherePreset,
  MapDisplayMode,
  OverlayCorners,
  RadarSite,
  TargetProfile,
  ThreatProfile,
} from '../types';

const VIEWSHED_SOURCE_ID = 'blindspot-viewshed-source';
const VIEWSHED_LAYER_ID = 'blindspot-viewshed-layer';
const SECTOR_PREVIEW_SOURCE_ID = 'blindspot-sector-preview-source';
const SECTOR_PREVIEW_FILL_LAYER_ID = 'blindspot-sector-preview-fill';
const SECTOR_PREVIEW_LINE_LAYER_ID = 'blindspot-sector-preview-line';
const BROCHURE_SOURCE_ID = 'blindspot-brochure-source';
const BROCHURE_LAYER_ID = 'blindspot-brochure-layer';
const C2_DATALINK_SOURCE_ID = 'blindspot-c2-datalink-source';
const C2_DATALINK_LAYER_ID = 'blindspot-c2-datalink-layer';

interface PendingViewshed {
  readonly width: number;
  readonly height: number;
  readonly bounds: OverlayCorners;
  readonly rgbaBuffer: ArrayBuffer;
}

interface PendingBrochure {
  readonly radars: readonly RadarSite[];
  readonly target: TargetProfile;
  readonly atmosphere: AtmospherePreset;
  readonly threat?: ThreatProfile;
}

interface PendingSectorPreview {
  readonly radars: readonly RadarSite[];
  readonly target: TargetProfile;
  readonly selectedRadarId: string | null;
  readonly atmosphere: AtmospherePreset;
  readonly threat?: ThreatProfile;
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

interface SectorFeature {
  readonly type: 'Feature';
  readonly properties: {
    readonly radarId: string;
    readonly selected: boolean;
    readonly role: 'wedge' | 'boresight';
  };
  readonly geometry:
    | {
        readonly type: 'Polygon';
        readonly coordinates: [number, number][][];
      }
    | {
        readonly type: 'LineString';
        readonly coordinates: [number, number][];
      };
}

interface SectorFeatureCollection {
  readonly type: 'FeatureCollection';
  readonly features: SectorFeature[];
}

function buildBrochureGeoJson(
  radars: readonly RadarSite[],
  target: TargetProfile,
  atmosphere: AtmospherePreset,
  threat?: ThreatProfile,
): LineFeatureCollection {
  const opts: BrochureRangeOptions = { target, atmosphere, threat };
  const features: LineFeature[] = [];
  for (const radar of radars) {
    if (!radar.enabled) {
      continue;
    }
    const envelope = generateBrochureEnvelope(radar, target.rcsM2, 128, opts);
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

function buildSectorPreviewGeoJson(
  radars: readonly RadarSite[],
  target: TargetProfile,
  selectedRadarId: string | null,
  atmosphere: AtmospherePreset,
  threat?: ThreatProfile,
): SectorFeatureCollection {
  const opts: BrochureRangeOptions = { target, atmosphere, threat };
  const features: SectorFeature[] = [];
  for (const radar of radars) {
    if (!radar.enabled || !radar.sectorEnabled || radar.sectorWidthDeg >= 360) {
      continue;
    }
    const envelope = generateBrochureEnvelope(radar, target.rcsM2, 96, opts);
    if (envelope.ring.length < 4) {
      continue;
    }
    const selected = radar.id === selectedRadarId;
    features.push({
      type: 'Feature',
      properties: { radarId: radar.id, selected, role: 'wedge' },
      geometry: {
        type: 'Polygon',
        coordinates: [envelope.ring.map((pt) => [pt.lng, pt.lat])],
      },
    });

    const effKm = effectiveStaticRadarRangeKm(radar, target, atmosphere, threat);
    if (effKm > 0) {
      const tip = destinationPoint(radar.position, radar.sectorAzimuthDeg, effKm * 1000);
      features.push({
        type: 'Feature',
        properties: { radarId: radar.id, selected, role: 'boresight' },
        geometry: {
          type: 'LineString',
          coordinates: [
            [radar.position.lng, radar.position.lat],
            [tip.lng, tip.lat],
          ],
        },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

/**
 * Manages the MapLibre viewshed image overlay, live directional sector wedge previews,
 * and dashed red Brochure Range rings.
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
  private displayMode: MapDisplayMode = 'full';
  private pendingViewshed: PendingViewshed | null = null;
  private pendingBrochure: PendingBrochure | null = null;
  private pendingSectorPreview: PendingSectorPreview | null = null;
  private pendingC2Datalinks: { readonly radars: readonly RadarSite[]; readonly enabled: boolean } | null = null;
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
    this.ensureSectorPreviewLayers();
    this.ensureBrochureLayer();

    if (this.pendingSectorPreview) {
      const next = this.pendingSectorPreview;
      this.pendingSectorPreview = null;
      this.applySectorPreview(
        next.radars,
        next.target,
        next.selectedRadarId,
        next.atmosphere,
        next.threat,
      );
    }

    if (this.pendingBrochure) {
      const next = this.pendingBrochure;
      this.pendingBrochure = null;
      this.applyBrochureGeoJson(next.radars, next.target, next.atmosphere, next.threat);
    }

    if (this.pendingC2Datalinks) {
      const next = this.pendingC2Datalinks;
      this.pendingC2Datalinks = null;
      this.applyC2Datalinks(next.radars, next.enabled);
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

  private ensureSectorPreviewLayers(): void {
    const beforeId = this.firstSymbolLayerId();
    if (!this.map.getSource(SECTOR_PREVIEW_SOURCE_ID)) {
      this.map.addSource(SECTOR_PREVIEW_SOURCE_ID, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }
    if (!this.map.getLayer(SECTOR_PREVIEW_FILL_LAYER_ID)) {
      this.map.addLayer(
        {
          id: SECTOR_PREVIEW_FILL_LAYER_ID,
          type: 'fill',
          source: SECTOR_PREVIEW_SOURCE_ID,
          filter: ['==', ['get', 'role'], 'wedge'],
          paint: {
            'fill-color': '#22d3ee',
            'fill-opacity': ['case', ['boolean', ['get', 'selected'], false], 0.1, 0.04],
          },
        },
        beforeId,
      );
    }
    if (!this.map.getLayer(SECTOR_PREVIEW_LINE_LAYER_ID)) {
      this.map.addLayer(
        {
          id: SECTOR_PREVIEW_LINE_LAYER_ID,
          type: 'line',
          source: SECTOR_PREVIEW_SOURCE_ID,
          filter: ['==', ['get', 'role'], 'boresight'],
          paint: {
            'line-color': '#22d3ee',
            'line-width': ['case', ['boolean', ['get', 'selected'], false], 2, 1.2],
            'line-opacity': ['case', ['boolean', ['get', 'selected'], false], 0.85, 0.35],
            'line-dasharray': [2, 2],
          },
        },
        beforeId,
      );
    }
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
    // Keep viewshed below sector previews, brochure rings, and symbol labels.
    const beforeId = this.map.getLayer(SECTOR_PREVIEW_FILL_LAYER_ID)
      ? SECTOR_PREVIEW_FILL_LAYER_ID
      : this.map.getLayer(BROCHURE_LAYER_ID)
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
              'raster-opacity': this.displayMode === 'cinematic' ? 0.2 : 0.72,
              'raster-fade-duration': 0,
              'raster-resampling': 'linear',
            },
          },
          this.map.getLayer(SECTOR_PREVIEW_FILL_LAYER_ID)
            ? SECTOR_PREVIEW_FILL_LAYER_ID
            : this.map.getLayer(BROCHURE_LAYER_ID)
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

  updateSectorPreview(
    radars: readonly RadarSite[],
    target: TargetProfile,
    selectedRadarId: string | null,
    atmosphere: AtmospherePreset = 'standard',
    threat?: ThreatProfile,
  ): void {
    if (this.destroyed) {
      return;
    }
    if (!this.styleReady) {
      this.pendingSectorPreview = { radars, target, selectedRadarId, atmosphere, threat };
      return;
    }
    this.applySectorPreview(radars, target, selectedRadarId, atmosphere, threat);
  }

  private applySectorPreview(
    radars: readonly RadarSite[],
    target: TargetProfile,
    selectedRadarId: string | null,
    atmosphere: AtmospherePreset,
    threat?: ThreatProfile,
  ): void {
    this.ensureSectorPreviewLayers();
    const source = this.map.getSource<GeoJSONSource>(SECTOR_PREVIEW_SOURCE_ID);
    if (!source) {
      return;
    }
    source.setData(buildSectorPreviewGeoJson(radars, target, selectedRadarId, atmosphere, threat));
  }

  updateBrochureRings(
    radars: readonly RadarSite[],
    target: TargetProfile,
    atmosphere: AtmospherePreset = 'standard',
    threat?: ThreatProfile,
  ): void {
    if (this.destroyed) {
      return;
    }
    if (!this.styleReady) {
      this.pendingBrochure = { radars, target, atmosphere, threat };
      return;
    }
    this.applyBrochureGeoJson(radars, target, atmosphere, threat);
  }

  private applyBrochureGeoJson(
    radars: readonly RadarSite[],
    target: TargetProfile,
    atmosphere: AtmospherePreset,
    threat?: ThreatProfile,
  ): void {
    this.ensureBrochureLayer();
    const source = this.map.getSource<GeoJSONSource>(BROCHURE_SOURCE_ID);
    if (!source) {
      return;
    }
    source.setData(buildBrochureGeoJson(radars, target, atmosphere, threat));
  }

  private ensureC2DatalinkLayer(): void {
    if (!this.map.getSource(C2_DATALINK_SOURCE_ID)) {
      this.map.addSource(C2_DATALINK_SOURCE_ID, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }
    if (!this.map.getLayer(C2_DATALINK_LAYER_ID)) {
      this.map.addLayer(
        {
          id: C2_DATALINK_LAYER_ID,
          type: 'line',
          source: C2_DATALINK_SOURCE_ID,
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
          },
          paint: {
            'line-color': [
              'match',
              ['get', 'kind'],
              'c2_relay',
              '#c084fc',
              'c2_sensor',
              '#a78bfa',
              '#818cf8',
            ],
            'line-width': 1.8,
            'line-opacity': 0.72,
            'line-dasharray': [3, 3],
          },
        },
        this.firstSymbolLayerId(),
      );
    }
  }

  updateC2Datalinks(radars: readonly RadarSite[], networkedIaccs: boolean): void {
    if (this.destroyed) {
      return;
    }
    if (!this.styleReady) {
      this.pendingC2Datalinks = { radars, enabled: networkedIaccs };
      return;
    }
    this.applyC2Datalinks(radars, networkedIaccs);
  }

  private applyC2Datalinks(radars: readonly RadarSite[], networkedIaccs: boolean): void {
    this.ensureC2DatalinkLayer();
    const source = this.map.getSource<GeoJSONSource>(C2_DATALINK_SOURCE_ID);
    if (!source) return;
    if (!networkedIaccs) {
      source.setData({ type: 'FeatureCollection', features: [] });
      return;
    }
    const conn = evaluateIaccsConnectivity(radars);
    source.setData({
      type: 'FeatureCollection',
      features: conn.edges.map((e) => ({
        type: 'Feature',
        properties: { kind: e.kind, distanceKm: e.distanceKm },
        geometry: {
          type: 'LineString',
          coordinates: [
            [e.from.lng, e.from.lat],
            [e.to.lng, e.to.lat],
          ],
        },
      })),
    });
  }

  setDisplayMode(mode: MapDisplayMode): void {
    this.displayMode = mode;
    if (!this.styleReady) {
      return;
    }
    if (this.map.getLayer(VIEWSHED_LAYER_ID)) {
      this.map.setPaintProperty(
        VIEWSHED_LAYER_ID,
        'raster-opacity',
        mode === 'cinematic' ? 0.2 : 0.72,
      );
    }
    if (this.map.getLayer(BROCHURE_LAYER_ID)) {
      const showBrochure = this.brochureVisible && mode !== 'cinematic';
      this.map.setLayoutProperty(
        BROCHURE_LAYER_ID,
        'visibility',
        showBrochure ? 'visible' : 'none',
      );
    }
  }

  setViewshedVisible(visible: boolean): void {
    if (!this.styleReady || !this.map.getLayer(VIEWSHED_LAYER_ID)) {
      return;
    }
    this.map.setLayoutProperty(VIEWSHED_LAYER_ID, 'visibility', visible ? 'visible' : 'none');
  }

  setBrochureVisible(visible: boolean): void {
    this.brochureVisible = visible;
    if (!this.styleReady || !this.map.getLayer(BROCHURE_LAYER_ID)) {
      return;
    }
    this.map.setLayoutProperty(
      BROCHURE_LAYER_ID,
      'visibility',
      visible && this.displayMode !== 'cinematic' ? 'visible' : 'none',
    );
  }

  destroy(): void {
    this.destroyed = true;
    this.map.off('sourcedata', this.handleSourceData);
    this.pendingViewshed = null;
    this.pendingBrochure = null;
    this.pendingSectorPreview = null;
    this.revokeAllUrls();
  }
}
