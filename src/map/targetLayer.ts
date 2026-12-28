import { Marker, type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import { destinationPoint } from '../physics';
import type { DefendedTarget } from '../types';

const KEEPOUT_SOURCE_ID = 'blindspot-keepout-source';
const KEEPOUT_FILL_LAYER_ID = 'blindspot-keepout-fill';
const KEEPOUT_LINE_LAYER_ID = 'blindspot-keepout-line';

interface KeepOutFeatureCollection {
  readonly type: 'FeatureCollection';
  readonly features: readonly {
    readonly type: 'Feature';
    readonly properties: { readonly enforced: boolean };
    readonly geometry: {
      readonly type: 'Polygon';
      readonly coordinates: readonly (readonly [number, number][])[];
    };
  }[];
}

function buildKeepOutGeoJson(
  target: DefendedTarget | null,
  enforced: boolean,
): KeepOutFeatureCollection {
  if (!target || target.keepOutRadiusKm <= 0) {
    return { type: 'FeatureCollection', features: [] };
  }

  const radiusM = target.keepOutRadiusKm * 1000;
  const ring: [number, number][] = [];
  const segments = 72;
  for (let i = 0; i <= segments; i++) {
    const bearing = (i / segments) * 360;
    const pt = destinationPoint(target.position, bearing, radiusM);
    ring.push([pt.lng, pt.lat]);
  }

  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { enforced },
        geometry: {
          type: 'Polygon',
          coordinates: [ring],
        },
      },
    ],
  };
}

/**
 * Renders the active Defended Target diamond marker and dashed amber Keep-Out Radius ring
 * on MapLibre GL JS.
 */
export class DefendedTargetLayer {
  private readonly map: MapLibreMap;
  private styleReady = false;
  private destroyed = false;
  private currentTarget: DefendedTarget | null = null;
  private enforceKeepOut = true;
  private marker: Marker | null = null;

  constructor(map: MapLibreMap) {
    this.map = map;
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
    this.ensureLayers();
    this.applyState();
  }

  private firstSymbolLayerId(): string | undefined {
    const style = this.map.getStyle();
    return style.layers.find((layer) => layer.type === 'symbol')?.id;
  }

  private ensureLayers(): void {
    const beforeId = this.firstSymbolLayerId();

    if (!this.map.getSource(KEEPOUT_SOURCE_ID)) {
      this.map.addSource(KEEPOUT_SOURCE_ID, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }

    if (!this.map.getLayer(KEEPOUT_FILL_LAYER_ID)) {
      this.map.addLayer(
        {
          id: KEEPOUT_FILL_LAYER_ID,
          type: 'fill',
          source: KEEPOUT_SOURCE_ID,
          paint: {
            'fill-color': '#f59e0b',
            'fill-opacity': ['case', ['get', 'enforced'], 0.09, 0.03],
          },
        },
        beforeId,
      );
    }

    if (!this.map.getLayer(KEEPOUT_LINE_LAYER_ID)) {
      this.map.addLayer(
        {
          id: KEEPOUT_LINE_LAYER_ID,
          type: 'line',
          source: KEEPOUT_SOURCE_ID,
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': ['case', ['get', 'enforced'], '#f59e0b', '#64748b'],
            'line-width': ['case', ['get', 'enforced'], 2.0, 1.2],
            'line-opacity': ['case', ['get', 'enforced'], 0.9, 0.45],
            'line-dasharray': [3, 2.5],
          },
        },
        beforeId,
      );
    }
  }

  sync(target: DefendedTarget | null, enforceKeepOut: boolean): void {
    this.currentTarget = target;
    this.enforceKeepOut = enforceKeepOut;
    if (this.styleReady && !this.destroyed) {
      this.applyState();
    }
  }

  private applyState(): void {
    const src = this.map.getSource(KEEPOUT_SOURCE_ID) as GeoJSONSource | undefined;
    if (src) {
      src.setData(buildKeepOutGeoJson(this.currentTarget, this.enforceKeepOut));
    }

    this.marker?.remove();
    this.marker = null;

    if (!this.currentTarget) {
      return;
    }

    const root = document.createElement('div');
    root.className = 'target-diamond-marker';
    root.dataset['enforced'] = this.enforceKeepOut ? 'true' : 'false';

    const pill = document.createElement('div');
    pill.className = 'target-diamond-pill font-mono-tabular';

    const titleEl = document.createElement('span');
    titleEl.className = 'target-diamond-title';
    titleEl.textContent = this.currentTarget.name;

    const subEl = document.createElement('span');
    subEl.className = 'target-diamond-sub';
    subEl.textContent = this.enforceKeepOut
      ? `${this.currentTarget.keepOutRadiusKm} km KEEP-OUT`
      : 'KEEP-OUT OFF';

    pill.append(titleEl, subEl);

    const icon = document.createElement('div');
    icon.className = 'target-diamond-icon';
    icon.innerHTML =
      '<svg viewBox="0 0 20 20" class="w-3.5 h-3.5" fill="none">' +
      '<polygon points="10,1.5 18.5,10 10,18.5 1.5,10" fill="rgba(245,158,11,0.22)" stroke="#f59e0b" stroke-width="2"/>' +
      '<circle cx="10" cy="10" r="2.2" fill="#fcd34d"/>' +
      '</svg>';

    root.append(pill, icon);

    this.marker = new Marker({ element: root, anchor: 'center' })
      .setLngLat([this.currentTarget.position.lng, this.currentTarget.position.lat])
      .addTo(this.map);
  }

  destroy(): void {
    this.destroyed = true;
    this.marker?.remove();
    this.marker = null;
  }
}
