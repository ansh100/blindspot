import {
  Map as MapLibreMap,
  NavigationControl,
  ScaleControl,
  setWorkerUrl,
} from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { HotspotPreset } from '../types';

export const OPENFREEMAP_DARK_STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';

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

  constructor(container: HTMLElement, initialHotspot: HotspotPreset) {
    ensureMapLibreWorker();

    this.map = new MapLibreMap({
      container,
      style: OPENFREEMAP_DARK_STYLE_URL,
      center: [initialHotspot.camera.center[0], initialHotspot.camera.center[1]],
      zoom: initialHotspot.camera.zoom,
      minZoom: 2,
      maxZoom: 16,
      canvasContextAttributes: {
        preserveDrawingBuffer: true,
      },
      attributionControl: {
        compact: true,
      },
      pitchWithRotate: false,
    });

    this.map.addControl(
      new NavigationControl({
        showCompass: true,
        showZoom: true,
        visualizePitch: false,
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

  flyToHotspot(hotspot: HotspotPreset): void {
    this.map.flyTo({
      center: [hotspot.camera.center[0], hotspot.camera.center[1]],
      zoom: hotspot.camera.zoom,
      duration: 1100,
      essential: true,
    });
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
