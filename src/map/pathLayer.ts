import { Marker, type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import type { GeoPoint, PathAnalysisResult, PathSample, PathSampleState } from '../types';

const ROUTE_SEGMENTS_SOURCE_ID = 'blindspot-route-segments-source';
const ROUTE_UNDETECTED_LAYER_ID = 'blindspot-route-undetected';
const ROUTE_DETECTED_LAYER_ID = 'blindspot-route-detected';
const ROUTE_LOCKED_CASING_LAYER_ID = 'blindspot-route-locked-casing';
const ROUTE_LOCKED_LAYER_ID = 'blindspot-route-locked';
const WAYPOINTS_SOURCE_ID = 'blindspot-waypoints-source';
const WAYPOINTS_CIRCLE_LAYER_ID = 'blindspot-waypoints-circles';
const WAYPOINTS_LABEL_LAYER_ID = 'blindspot-waypoints-labels';

interface RouteLineFeature {
  readonly type: 'Feature';
  readonly properties: { readonly state: PathSampleState };
  readonly geometry: {
    readonly type: 'LineString';
    readonly coordinates: [number, number][];
  };
}

interface RouteFeatureCollection {
  readonly type: 'FeatureCollection';
  readonly features: RouteLineFeature[];
}

interface WaypointPointFeature {
  readonly type: 'Feature';
  readonly properties: { readonly label: string };
  readonly geometry: {
    readonly type: 'Point';
    readonly coordinates: [number, number];
  };
}

interface WaypointFeatureCollection {
  readonly type: 'FeatureCollection';
  readonly features: WaypointPointFeature[];
}

function buildRouteSegmentsGeoJson(
  waypoints: readonly GeoPoint[],
  analysis: PathAnalysisResult | null,
): RouteFeatureCollection {
  const features: RouteLineFeature[] = [];

  if (analysis && analysis.samples.length >= 2) {
    let currentState: PathSampleState = analysis.samples[0]?.state ?? 'undetected';
    let currentCoords: [number, number][] = [];

    for (let i = 0; i < analysis.samples.length; i++) {
      const sample = analysis.samples[i];
      if (!sample) continue;
      const coord: [number, number] = [sample.position.lng, sample.position.lat];

      if (currentCoords.length === 0) {
        currentState = sample.state;
        currentCoords.push(coord);
        continue;
      }

      if (sample.state !== currentState) {
        currentCoords.push(coord);
        if (currentCoords.length >= 2) {
          features.push({
            type: 'Feature',
            properties: { state: currentState },
            geometry: { type: 'LineString', coordinates: currentCoords },
          });
        }
        currentState = sample.state;
        currentCoords = [coord];
      } else {
        currentCoords.push(coord);
      }
    }

    if (currentCoords.length >= 2) {
      features.push({
        type: 'Feature',
        properties: { state: currentState },
        geometry: { type: 'LineString', coordinates: currentCoords },
      });
    }
  } else if (waypoints.length >= 2) {
    features.push({
      type: 'Feature',
      properties: { state: 'undetected' },
      geometry: {
        type: 'LineString',
        coordinates: waypoints.map((wp) => [wp.lng, wp.lat]),
      },
    });
  }

  return { type: 'FeatureCollection', features };
}

function buildWaypointsGeoJson(waypoints: readonly GeoPoint[]): WaypointFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: waypoints.map((wp, idx) => ({
      type: 'Feature',
      properties: { label: `W${idx + 1}` },
      geometry: {
        type: 'Point',
        coordinates: [wp.lng, wp.lat],
      },
    })),
  };
}

function createPinMarker(
  kind: 'detect' | 'intercept',
  title: string,
  subtitle: string,
): HTMLElement {
  const root = document.createElement('div');
  root.className = `event-pin event-pin-${kind}`;

  const pill = document.createElement('div');
  pill.className = 'event-pin-pill font-mono-tabular';

  const titleEl = document.createElement('span');
  titleEl.className = 'event-pin-title';
  titleEl.textContent = title;

  const subEl = document.createElement('span');
  subEl.className = 'event-pin-sub';
  subEl.textContent = subtitle;

  pill.append(titleEl, subEl);

  const badge = document.createElement('div');
  badge.className = 'event-pin-icon';
  badge.innerHTML =
    kind === 'intercept'
      ? '<svg viewBox="0 0 16 16" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5"/></svg>'
      : '<svg viewBox="0 0 16 16" class="w-3 h-3" fill="currentColor"><polygon points="8,1.5 14.5,8 8,14.5 1.5,8"/></svg>';

  root.append(pill, badge);
  return root;
}

export function interpolateSampleAtProgress(
  samples: readonly PathSample[],
  progress01: number,
): {
  readonly sample: PathSample;
  readonly position: GeoPoint;
  readonly headingDeg: number;
  readonly altitudeMsl: number;
  readonly terrainM: number;
} | null {
  if (samples.length === 0) {
    return null;
  }
  const clamped = Math.min(1, Math.max(0, Number.isFinite(progress01) ? progress01 : 0));
  const exactIdx = clamped * (samples.length - 1);
  const idx0 = Math.floor(exactIdx);
  const idx1 = Math.min(samples.length - 1, idx0 + 1);
  const t = exactIdx - idx0;

  const s0 = samples[idx0];
  const s1 = samples[idx1];
  if (!s0 || !s1) {
    return null;
  }

  return {
    sample: t < 0.5 ? s0 : s1,
    position: {
      lat: s0.position.lat + (s1.position.lat - s0.position.lat) * t,
      lng: s0.position.lng + (s1.position.lng - s0.position.lng) * t,
    },
    headingDeg: s0.headingDeg,
    altitudeMsl: s0.targetAltitudeMsl + (s1.targetAltitudeMsl - s0.targetAltitudeMsl) * t,
    terrainM: s0.terrainElevationM + (s1.terrainElevationM - s0.terrainElevationM) * t,
  };
}

/**
 * Renders color-coded attack route segments (undetected / detected / locked),
 * numbered waypoint dots, First Detection & Intercept callout pins, and a smooth
 * animated directional threat marker on MapLibre.
 */
export class PathLayer {
  private readonly map: MapLibreMap;
  private styleReady = false;
  private destroyed = false;

  private waypoints: readonly GeoPoint[] = [];
  private analysis: PathAnalysisResult | null = null;
  private progress = 0;

  private firstDetectMarker: Marker | null = null;
  private interceptMarker: Marker | null = null;
  private threatMarker: Marker | null = null;
  private threatIconWrap: HTMLElement | null = null;
  private threatRoot: HTMLElement | null = null;
  private threatBadgeEl: HTMLElement | null = null;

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
    this.applyRouteData();
    this.syncEventPins();
    this.updateThreatCursor();
  }

  private firstSymbolLayerId(): string | undefined {
    const style = this.map.getStyle();
    return style.layers.find((layer) => layer.type === 'symbol')?.id;
  }

  private ensureLayers(): void {
    const beforeId = this.firstSymbolLayerId();

    if (!this.map.getSource(ROUTE_SEGMENTS_SOURCE_ID)) {
      this.map.addSource(ROUTE_SEGMENTS_SOURCE_ID, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }

    if (!this.map.getLayer(ROUTE_UNDETECTED_LAYER_ID)) {
      this.map.addLayer(
        {
          id: ROUTE_UNDETECTED_LAYER_ID,
          type: 'line',
          source: ROUTE_SEGMENTS_SOURCE_ID,
          filter: ['==', ['get', 'state'], 'undetected'],
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#bae6fd',
            'line-width': 2.6,
            'line-opacity': 0.9,
            'line-dasharray': [2.5, 2],
          },
        },
        beforeId,
      );
    }

    if (!this.map.getLayer(ROUTE_DETECTED_LAYER_ID)) {
      this.map.addLayer(
        {
          id: ROUTE_DETECTED_LAYER_ID,
          type: 'line',
          source: ROUTE_SEGMENTS_SOURCE_ID,
          filter: ['==', ['get', 'state'], 'detected'],
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#f59e0b',
            'line-width': 3.4,
            'line-opacity': 0.95,
          },
        },
        beforeId,
      );
    }

    if (!this.map.getLayer(ROUTE_LOCKED_CASING_LAYER_ID)) {
      this.map.addLayer(
        {
          id: ROUTE_LOCKED_CASING_LAYER_ID,
          type: 'line',
          source: ROUTE_SEGMENTS_SOURCE_ID,
          filter: ['==', ['get', 'state'], 'locked'],
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#ef4444',
            'line-width': 7,
            'line-opacity': 0.25,
          },
        },
        beforeId,
      );
    }

    if (!this.map.getLayer(ROUTE_LOCKED_LAYER_ID)) {
      this.map.addLayer(
        {
          id: ROUTE_LOCKED_LAYER_ID,
          type: 'line',
          source: ROUTE_SEGMENTS_SOURCE_ID,
          filter: ['==', ['get', 'state'], 'locked'],
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#ef4444',
            'line-width': 3.8,
            'line-opacity': 0.98,
          },
        },
        beforeId,
      );
    }

    if (!this.map.getSource(WAYPOINTS_SOURCE_ID)) {
      this.map.addSource(WAYPOINTS_SOURCE_ID, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }

    if (!this.map.getLayer(WAYPOINTS_CIRCLE_LAYER_ID)) {
      this.map.addLayer(
        {
          id: WAYPOINTS_CIRCLE_LAYER_ID,
          type: 'circle',
          source: WAYPOINTS_SOURCE_ID,
          paint: {
            'circle-radius': 5,
            'circle-color': '#0b0f14',
            'circle-stroke-color': '#e2e8f0',
            'circle-stroke-width': 2,
          },
        },
        beforeId,
      );
    }

    if (!this.map.getLayer(WAYPOINTS_LABEL_LAYER_ID)) {
      const styleFont = this.resolveStyleFont();
      this.map.addLayer({
        id: WAYPOINTS_LABEL_LAYER_ID,
        type: 'symbol',
        source: WAYPOINTS_SOURCE_ID,
        layout: {
          'text-field': ['get', 'label'],
          'text-font': styleFont,
          'text-size': 10,
          'text-offset': [0, 1.35],
          'text-allow-overlap': true,
        },
        paint: {
          'text-color': '#e2e8f0',
          'text-halo-color': '#0b0f14',
          'text-halo-width': 1.5,
        },
      });
    }
  }

  private resolveStyleFont(): string[] {
    const style = this.map.getStyle();
    for (const layer of style.layers) {
      if (layer.type !== 'symbol') continue;
      const layout = layer.layout;
      if (!layout || typeof layout !== 'object') continue;
      const font = (layout as Record<string, unknown>)['text-font'];
      if (Array.isArray(font) && font.length > 0 && font.every((f) => typeof f === 'string')) {
        return [...font];
      }
    }
    return ['Noto Sans Regular'];
  }

  sync(
    waypoints: readonly GeoPoint[],
    analysis: PathAnalysisResult | null,
    progress01: number,
  ): void {
    this.waypoints = waypoints;
    this.analysis = analysis;
    this.progress = progress01;
    if (!this.styleReady || this.destroyed) {
      return;
    }
    this.applyRouteData();
    this.syncEventPins();
    this.updateThreatCursor();
  }

  setProgress(progress01: number): void {
    this.progress = progress01;
    if (!this.styleReady || this.destroyed) {
      return;
    }
    this.updateThreatCursor();
  }

  private applyRouteData(): void {
    this.ensureLayers();
    const segSource = this.map.getSource<GeoJSONSource>(ROUTE_SEGMENTS_SOURCE_ID);
    segSource?.setData(buildRouteSegmentsGeoJson(this.waypoints, this.analysis));

    const wpSource = this.map.getSource<GeoJSONSource>(WAYPOINTS_SOURCE_ID);
    wpSource?.setData(buildWaypointsGeoJson(this.waypoints));
  }

  private syncEventPins(): void {
    if (this.firstDetectMarker) {
      this.firstDetectMarker.remove();
      this.firstDetectMarker = null;
    }
    if (this.interceptMarker) {
      this.interceptMarker.remove();
      this.interceptMarker = null;
    }

    if (!this.analysis) {
      return;
    }

    const { verdict } = this.analysis;
    if (verdict.firstDetectionPosition && verdict.firstDetectionKm !== null) {
      const el = createPinMarker(
        'detect',
        '1ST DETECT',
        `${verdict.firstDetectionKm.toFixed(0)} km`,
      );
      this.firstDetectMarker = new Marker({ element: el, anchor: 'center' })
        .setLngLat([verdict.firstDetectionPosition.lng, verdict.firstDetectionPosition.lat])
        .addTo(this.map);
    }

    if (verdict.interceptPosition && verdict.interceptKm !== null) {
      const el = createPinMarker(
        'intercept',
        'INTERCEPT',
        `${verdict.interceptKm.toFixed(0)} km · T+${(verdict.interceptTimeSec ?? 0).toFixed(0)}s`,
      );
      this.interceptMarker = new Marker({ element: el, anchor: 'center' })
        .setLngLat([verdict.interceptPosition.lng, verdict.interceptPosition.lat])
        .addTo(this.map);
    }
  }

  private ensureThreatMarker(): void {
    if (this.threatMarker) {
      return;
    }

    const root = document.createElement('div');
    root.className = 'threat-marker';
    root.dataset['state'] = 'undetected';

    const badge = document.createElement('div');
    badge.className = 'threat-marker-badge font-mono-tabular';

    const iconWrap = document.createElement('div');
    iconWrap.className = 'threat-marker-icon';
    iconWrap.innerHTML =
      '<svg viewBox="0 0 24 24" class="w-5 h-5" fill="currentColor">' +
      '<path d="M12 2L19 20L12 16L5 20L12 2Z"/>' +
      '</svg>';

    root.append(badge, iconWrap);
    this.threatRoot = root;
    this.threatIconWrap = iconWrap;
    this.threatBadgeEl = badge;
    this.threatMarker = new Marker({ element: root, anchor: 'center' })
      .setLngLat([0, 0])
      .addTo(this.map);
  }

  private updateThreatCursor(): void {
    const samples = this.analysis?.samples ?? [];
    const interp = interpolateSampleAtProgress(samples, this.progress);
    if (!interp) {
      if (this.threatMarker) {
        this.threatMarker.remove();
        this.threatMarker = null;
        this.threatRoot = null;
        this.threatIconWrap = null;
        this.threatBadgeEl = null;
      }
      return;
    }

    this.ensureThreatMarker();
    if (!this.threatMarker || !this.threatRoot || !this.threatIconWrap || !this.threatBadgeEl) {
      return;
    }

    this.threatMarker.setLngLat([interp.position.lng, interp.position.lat]);
    this.threatRoot.dataset['state'] = interp.sample.state;
    this.threatIconWrap.style.transform = `rotate(${interp.headingDeg.toFixed(1)}deg)`;

    const stateTag =
      interp.sample.state === 'locked'
        ? 'LOCKED'
        : interp.sample.state === 'detected'
          ? 'DETECT'
          : 'MASKED';
    this.threatBadgeEl.textContent = `${stateTag} · ${Math.round(interp.altitudeMsl).toLocaleString()}m`;
  }

  destroy(): void {
    this.destroyed = true;
    this.firstDetectMarker?.remove();
    this.interceptMarker?.remove();
    this.threatMarker?.remove();
    this.firstDetectMarker = null;
    this.interceptMarker = null;
    this.threatMarker = null;
  }
}
