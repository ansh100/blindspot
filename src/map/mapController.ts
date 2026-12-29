import {
  Map as MapLibreMap,
  type MapMouseEvent,
  NavigationControl,
  ScaleControl,
  setWorkerUrl,
} from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { TERRARIUM_URL_TEMPLATE } from '../physics';
import type { GeoPoint, HotspotPreset, MapDisplayMode, ScenarioCameraSnapshot } from '../types';

export const OPENFREEMAP_DARK_STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';

const HILLSHADE_DEM_SOURCE_ID = 'blindspot-hillshade-dem';
const TERRAIN_DEM_SOURCE_ID = 'blindspot-terrain-dem';
const HILLSHADE_LAYER_ID = 'blindspot-3d-hillshade';
const TERRAIN_EXAGGERATION = 1.4;
const TERRAIN_3D_PITCH = 56;

let workerConfigured = false;

function ensureMapLibreWorker(): void {
  if (!workerConfigured) {
    setWorkerUrl(workerUrl);
    workerConfigured = true;
  }
}

export interface CameraViewState {
  readonly lat: number;
  readonly lng: number;
  readonly zoom: number;
}

export class MapController {
  private readonly map: MapLibreMap;
  private terrain3d = false;
  private terrainSourcesReady = false;
  private displayMode: MapDisplayMode = 'full';
  private originalBasemapSymbolVisibility = new Map<string, 'visible' | 'none'>();

  constructor(
    container: HTMLElement,
    initialHotspot: HotspotPreset,
    initialCamera?: ScenarioCameraSnapshot,
  ) {
    ensureMapLibreWorker();

    this.terrain3d = initialCamera?.is3D ?? false;

    this.map = new MapLibreMap({
      container,
      style: OPENFREEMAP_DARK_STYLE_URL,
      center: initialCamera
        ? [initialCamera.center.lng, initialCamera.center.lat]
        : [initialHotspot.camera.center[0], initialHotspot.camera.center[1]],
      zoom: initialCamera?.zoom ?? initialHotspot.camera.zoom,
      pitch: initialCamera?.pitch ?? 0,
      bearing: initialCamera?.bearing ?? 0,
      minZoom: 2,
      maxZoom: 16,
      maxPitch: 68,
      canvasContextAttributes: {
        preserveDrawingBuffer: true,
      },
      attributionControl: {
        compact: true,
      },
      pitchWithRotate: true,
    });

    this.map.addControl(
      new NavigationControl({
        showCompass: true,
        showZoom: true,
        visualizePitch: true,
      }),
      'top-right',
    );

    this.map.addControl(
      new ScaleControl({
        maxWidth: 110,
        unit: 'metric',
      }),
      'bottom-right',
    );

    this.onLoad(() => {
      this.ensureTerrainLayers();
      this.applyDisplayModeToBasemap();
    });

    this.map.on('style.load', () => {
      this.terrainSourcesReady = false;
      this.originalBasemapSymbolVisibility.clear();
      this.ensureTerrainLayers();
      this.applyDisplayModeToBasemap();
    });
  }

  setDisplayMode(mode: MapDisplayMode): void {
    this.displayMode = mode;
    if (this.map.isStyleLoaded()) {
      this.applyDisplayModeToBasemap();
    }
  }

  private applyDisplayModeToBasemap(): void {
    const style = this.map.getStyle();
    if (!style || !Array.isArray(style.layers)) return;
    const hideLabels = this.displayMode === 'clean_labels' || this.displayMode === 'cinematic';

    for (const layer of style.layers) {
      if (layer.type !== 'symbol') continue;
      if (layer.id.startsWith('blindspot-')) continue;
      if (!this.originalBasemapSymbolVisibility.has(layer.id)) {
        const currentVis = this.map.getLayoutProperty(layer.id, 'visibility');
        this.originalBasemapSymbolVisibility.set(
          layer.id,
          currentVis === 'none' ? 'none' : 'visible',
        );
      }
      const nextVis = hideLabels
        ? 'none'
        : (this.originalBasemapSymbolVisibility.get(layer.id) ?? 'visible');
      this.map.setLayoutProperty(layer.id, 'visibility', nextVis);
    }
  }

  private ensureTerrainLayers(): void {
    if (!this.map.isStyleLoaded() && !this.map.getStyle()) {
      return;
    }

    const demConfig = {
      type: 'raster-dem' as const,
      tiles: [TERRARIUM_URL_TEMPLATE],
      tileSize: 256,
      encoding: 'terrarium' as const,
      maxzoom: 12,
    };

    try {
      if (!this.map.getSource(HILLSHADE_DEM_SOURCE_ID)) {
        this.map.addSource(HILLSHADE_DEM_SOURCE_ID, demConfig);
      }
      if (!this.map.getSource(TERRAIN_DEM_SOURCE_ID)) {
        this.map.addSource(TERRAIN_DEM_SOURCE_ID, demConfig);
      }

      if (!this.map.getLayer(HILLSHADE_LAYER_ID)) {
        const style = this.map.getStyle();
        const layers = Array.isArray(style?.layers) ? style.layers : [];
        // Insert strictly below every blindspot-* overlay (viewshed, brochure, C2, routes) and basemap lines/symbols
        const beforeLayerId = layers.find(
          (layer) =>
            layer.id.startsWith('blindspot-') ||
            layer.type === 'line' ||
            layer.type === 'symbol',
        )?.id;

        this.map.addLayer(
          {
            id: HILLSHADE_LAYER_ID,
            type: 'hillshade',
            source: HILLSHADE_DEM_SOURCE_ID,
            layout: {
              visibility: this.terrain3d ? 'visible' : 'none',
            },
            paint: {
              'hillshade-shadow-color': '#020617',
              'hillshade-highlight-color': '#64748b',
              'hillshade-accent-color': '#0f172a',
              'hillshade-exaggeration': 0.28,
            },
          },
          beforeLayerId,
        );
      }

      this.terrainSourcesReady = true;
      this.applyTerrainToStyle();
    } catch {
      // Software-WebGL or partial style load fallback: remain safely in 2D without throwing
      this.terrain3d = false;
    }
  }

  private applyTerrainToStyle(): void {
    if (!this.terrainSourcesReady) {
      return;
    }
    try {
      if (this.map.getLayer(HILLSHADE_LAYER_ID)) {
        this.map.setLayoutProperty(
          HILLSHADE_LAYER_ID,
          'visibility',
          this.terrain3d ? 'visible' : 'none',
        );
      }
    } catch {
      // Ignore layout updates if style is mid-transition
    }

    try {
      this.map.setTerrain(
        this.terrain3d
          ? { source: TERRAIN_DEM_SOURCE_ID, exaggeration: TERRAIN_EXAGGERATION }
          : null,
      );
    } catch {
      this.terrain3d = false;
    }

    try {
      if (typeof this.map.setSky === 'function') {
        if (this.terrain3d) {
          this.map.setSky({
            'sky-color': '#0b1220',
            'horizon-color': '#1e293b',
            'sky-horizon-blend': 0.5,
          });
        } else {
          this.map.setSky({
            'sky-color': '#0b0f14',
            'horizon-color': '#0b0f14',
            'sky-horizon-blend': 0,
          });
        }
      }
    } catch {
      // Sky rendering is optional visual polish
    }
  }

  getMap(): MapLibreMap {
    return this.map;
  }

  getViewState(): CameraViewState {
    const center = this.map.getCenter();
    return {
      lat: center.lat,
      lng: center.lng,
      zoom: this.map.getZoom(),
    };
  }

  getFullCameraState(): ScenarioCameraSnapshot {
    const center = this.map.getCenter();
    return {
      center: { lat: center.lat, lng: center.lng },
      zoom: this.map.getZoom(),
      pitch: this.map.getPitch(),
      bearing: this.map.getBearing(),
      is3D: this.terrain3d,
    };
  }

  applyCameraSnapshot(camera: ScenarioCameraSnapshot): void {
    this.terrain3d = camera.is3D;
    this.applyTerrainToStyle();
    this.map.jumpTo({
      center: [camera.center.lng, camera.center.lat],
      zoom: camera.zoom,
      pitch: camera.is3D ? Math.max(camera.pitch, 35) : camera.pitch,
      bearing: camera.bearing,
    });
  }

  getCenterPoint(): GeoPoint {
    const center = this.map.getCenter();
    return { lat: center.lat, lng: center.lng };
  }

  isTerrain3D(): boolean {
    return this.terrain3d;
  }

  getPitch(): number {
    return this.map.getPitch();
  }

  setTerrain3D(enabled: boolean): void {
    this.terrain3d = enabled;
    if (!this.terrainSourcesReady) {
      return;
    }

    this.applyTerrainToStyle();

    if (this.terrain3d) {
      this.map.easeTo({
        pitch: TERRAIN_3D_PITCH,
        duration: 600,
        essential: true,
      });
    } else {
      this.map.easeTo({
        pitch: 0,
        bearing: 0,
        duration: 450,
        essential: true,
      });
    }
  }

  setCrosshairCursor(active: boolean): void {
    this.map.getCanvas().style.cursor = active ? 'crosshair' : '';
  }

  flyToHotspot(hotspot: HotspotPreset): void {
    this.map.flyTo({
      center: [hotspot.camera.center[0], hotspot.camera.center[1]],
      zoom: hotspot.camera.zoom,
      pitch: this.terrain3d ? TERRAIN_3D_PITCH : 0,
      duration: 1100,
      essential: true,
    });
  }

  flyToPoint(point: GeoPoint, zoom?: number): void {
    this.map.flyTo({
      center: [point.lng, point.lat],
      zoom: zoom ?? Math.max(this.map.getZoom(), 7.5),
      pitch: this.terrain3d ? TERRAIN_3D_PITCH : 0,
      duration: 950,
      essential: true,
    });
  }

  onMapClick(listener: (point: GeoPoint) => void): () => void {
    const handler = (event: MapMouseEvent): void => {
      listener({ lat: event.lngLat.lat, lng: event.lngLat.lng });
    };
    this.map.on('click', handler);
    return () => {
      this.map.off('click', handler);
    };
  }

  onViewChange(listener: (view: CameraViewState) => void): () => void {
    const handler = (): void => {
      listener(this.getViewState());
    };
    this.map.on('move', handler);
    return () => {
      this.map.off('move', handler);
    };
  }

  onLoad(listener: () => void): void {
    if (this.map.isStyleLoaded()) {
      listener();
      return;
    }
    this.map.once('load', listener);
  }

  destroy(): void {
    this.map.remove();
  }
}
