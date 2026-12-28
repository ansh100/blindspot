import { Marker, type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import { destinationPoint, normalizeDegrees } from '../physics';
import type { GeoPoint, StandoffJammer, ViewshedQuality } from '../types';

const SOJ_STROBE_SOURCE_ID = 'blindspot-soj-strobe-source';
const SOJ_STROBE_FILL_LAYER_ID = 'blindspot-soj-strobe-fill';
const SOJ_STROBE_LINE_LAYER_ID = 'blindspot-soj-strobe-line';
const SOJ_STROBE_RANGE_M = 240_000;

export interface EwLayerCallbacks {
  readonly onJammerMove: (position: GeoPoint, quality: ViewshedQuality) => void;
}

interface StrobeFeatureCollection {
  readonly type: 'FeatureCollection';
  readonly features: readonly (
    | {
        readonly type: 'Feature';
        readonly properties: { readonly role: 'wedge' };
        readonly geometry: {
          readonly type: 'Polygon';
          readonly coordinates: [number, number][][];
        };
      }
    | {
        readonly type: 'Feature';
        readonly properties: { readonly role: 'boresight' };
        readonly geometry: {
          readonly type: 'LineString';
          readonly coordinates: [number, number][];
        };
      }
  )[];
}

function buildJammerStrobeGeoJson(jammer: StandoffJammer | null): StrobeFeatureCollection {
  if (!jammer || !jammer.enabled) {
    return { type: 'FeatureCollection', features: [] };
  }

  const half = Math.max(5, jammer.beamWidthDeg / 2);
  const startAz = normalizeDegrees(jammer.azimuthDeg - half);
  const steps = 28;
  const ring: [number, number][] = [[jammer.position.lng, jammer.position.lat]];
  for (let i = 0; i <= steps; i++) {
    const az = normalizeDegrees(startAz + (i / steps) * jammer.beamWidthDeg);
    const pt = destinationPoint(jammer.position, az, SOJ_STROBE_RANGE_M);
    ring.push([pt.lng, pt.lat]);
  }
  ring.push([jammer.position.lng, jammer.position.lat]);

  const tip = destinationPoint(jammer.position, jammer.azimuthDeg, SOJ_STROBE_RANGE_M);

  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { role: 'wedge' },
        geometry: {
          type: 'Polygon',
          coordinates: [ring],
        },
      },
      {
        type: 'Feature',
        properties: { role: 'boresight' },
        geometry: {
          type: 'LineString',
          coordinates: [
            [jammer.position.lng, jammer.position.lat],
            [tip.lng, tip.lat],
          ],
        },
      },
    ],
  };
}

/**
 * Renders the draggable Standoff EW Jammer (SOJ) aircraft marker and its translucent
 * magenta/purple jamming strobe wedge on MapLibre.
 */
export class EwLayer {
  private readonly map: MapLibreMap;
  private readonly callbacks: EwLayerCallbacks;
  private styleReady = false;
  private destroyed = false;
  private currentJammer: StandoffJammer | null = null;
  private marker: Marker | null = null;
  private pillSubEl: HTMLElement | null = null;
  private iconWrapEl: HTMLElement | null = null;
  private wasDragged = false;
  private lastDragEmitMs = 0;

  constructor(map: MapLibreMap, callbacks: EwLayerCallbacks) {
    this.map = map;
    this.callbacks = callbacks;
    if (this.map.isStyleLoaded()) {
      this.onStyleReady();
    } else {
      this.map.once('load', () => {
        this.onStyleReady();
      });
    }
  }

  private onStyleReady(): void {
    if (this.destroyed) return;
    this.styleReady = true;
    this.ensureLayers();
    this.applyState();
  }

  private firstSymbolLayerId(): string | undefined {
    const style = this.map.getStyle();
    return style.layers.find((layer) => layer.type === 'symbol')?.id;
  }

  private ensureLayers(): void {
    const beforeId = this.firstSymbolLayerId();

    if (!this.map.getSource(SOJ_STROBE_SOURCE_ID)) {
      this.map.addSource(SOJ_STROBE_SOURCE_ID, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }

    if (!this.map.getLayer(SOJ_STROBE_FILL_LAYER_ID)) {
      this.map.addLayer(
        {
          id: SOJ_STROBE_FILL_LAYER_ID,
          type: 'fill',
          source: SOJ_STROBE_SOURCE_ID,
          filter: ['==', ['get', 'role'], 'wedge'],
          paint: {
            'fill-color': '#d946ef',
            'fill-opacity': 0.12,
          },
        },
        beforeId,
      );
    }

    if (!this.map.getLayer(SOJ_STROBE_LINE_LAYER_ID)) {
      this.map.addLayer(
        {
          id: SOJ_STROBE_LINE_LAYER_ID,
          type: 'line',
          source: SOJ_STROBE_SOURCE_ID,
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#e879f9',
            'line-width': ['case', ['==', ['get', 'role'], 'boresight'], 2.0, 1.4],
            'line-opacity': ['case', ['==', ['get', 'role'], 'boresight'], 0.85, 0.55],
            'line-dasharray': [3, 2.5],
          },
        },
        beforeId,
      );
    }
  }

  sync(jammer: StandoffJammer | null): void {
    this.currentJammer = jammer;
    if (this.styleReady && !this.destroyed) {
      this.applyState();
    }
  }

  private applyState(): void {
    this.ensureLayers();
    const src = this.map.getSource<GeoJSONSource>(SOJ_STROBE_SOURCE_ID);
    src?.setData(buildJammerStrobeGeoJson(this.currentJammer));

    const jammer = this.currentJammer;
    if (!jammer || !jammer.enabled) {
      this.marker?.remove();
      this.marker = null;
      this.pillSubEl = null;
      this.iconWrapEl = null;
      return;
    }

    if (!this.marker) {
      const root = document.createElement('div');
      root.className = 'soj-marker';
      root.id = 'soj-jammer-marker';
      root.setAttribute('role', 'button');
      root.setAttribute('tabindex', '0');
      root.setAttribute('aria-label', 'Standoff EW Jammer');

      const pill = document.createElement('div');
      pill.className = 'soj-marker-pill font-mono-tabular';

      const title = document.createElement('span');
      title.className = 'soj-marker-title';
      title.textContent = 'SOJ EW';

      const sub = document.createElement('span');
      sub.className = 'soj-marker-sub';
      pill.append(title, sub);

      const iconWrap = document.createElement('div');
      iconWrap.className = 'soj-marker-icon';
      iconWrap.innerHTML =
        '<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor">' +
        '<path d="M12 2L16 11L22 14L16 16L14 22L12 18L10 22L8 16L2 14L8 11L12 2Z"/>' +
        '</svg>';

      root.append(pill, iconWrap);
      this.pillSubEl = sub;
      this.iconWrapEl = iconWrap;

      const marker = new Marker({
        element: root,
        anchor: 'center',
        draggable: true,
      })
        .setLngLat([jammer.position.lng, jammer.position.lat])
        .addTo(this.map);

      marker.on('dragstart', () => {
        this.wasDragged = true;
      });

      marker.on('drag', () => {
        const now = performance.now();
        if (now - this.lastDragEmitMs < 90) return;
        this.lastDragEmitMs = now;
        const ll = marker.getLngLat();
        this.callbacks.onJammerMove({ lat: ll.lat, lng: ll.lng }, 'preview');
      });

      marker.on('dragend', () => {
        this.wasDragged = false;
        const ll = marker.getLngLat();
        this.callbacks.onJammerMove({ lat: ll.lat, lng: ll.lng }, 'full');
      });

      this.marker = marker;
    }

    if (!this.wasDragged) {
      this.marker.setLngLat([jammer.position.lng, jammer.position.lat]);
    }
    if (this.pillSubEl) {
      this.pillSubEl.textContent = `${jammer.jamPowerKw} kW · ${jammer.azimuthDeg}°`;
    }
    if (this.iconWrapEl) {
      this.iconWrapEl.style.transform = `rotate(${jammer.azimuthDeg}deg)`;
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.marker?.remove();
    this.marker = null;
    this.pillSubEl = null;
    this.iconWrapEl = null;
  }
}
