import { Marker, type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import {
  computeRouteLengthMeters,
  haversineDistanceMeters,
  initialBearingDeg,
  sampleTrajectoryAtTime,
} from '../physics';
import type {
  AttackAxis,
  GeoPoint,
  InterceptorPhase,
  LaunchedInterceptor,
  MapDisplayMode,
  PathAnalysisResult,
  PathSample,
  PathSampleState,
  SalvoPlaybackResult,
} from '../types';

const ROUTE_SEGMENTS_SOURCE_ID = 'blindspot-route-segments-source';
const SECONDARY_AXES_SOURCE_ID = 'blindspot-secondary-axes-source';
const SECONDARY_AXES_LINE_LAYER_ID = 'blindspot-secondary-axes-line';
const SECONDARY_AXES_LABEL_LAYER_ID = 'blindspot-secondary-axes-labels';
const SECONDARY_AXIS_COLORS: readonly string[] = ['#f59e0b', '#a78bfa', '#22d3ee'];
const ROUTE_UNDETECTED_LAYER_ID = 'blindspot-route-undetected';
const ROUTE_DETECTED_LAYER_ID = 'blindspot-route-detected';
const ROUTE_LOCKED_CASING_LAYER_ID = 'blindspot-route-locked-casing';
const ROUTE_LOCKED_LAYER_ID = 'blindspot-route-locked';
const WAYPOINTS_SOURCE_ID = 'blindspot-waypoints-source';
const WAYPOINTS_CIRCLE_LAYER_ID = 'blindspot-waypoints-circles';
const WAYPOINTS_LABEL_LAYER_ID = 'blindspot-waypoints-labels';
const INTERCEPTOR_TRAILS_SOURCE_ID = 'blindspot-interceptor-trails-source';
const INTERCEPTOR_MIDCOURSE_LAYER_ID = 'blindspot-interceptor-midcourse';
const INTERCEPTOR_PITBULL_LAYER_ID = 'blindspot-interceptor-pitbull';
const INTERCEPTOR_LOST_LAYER_ID = 'blindspot-interceptor-lost';

interface InterceptorTrailFeature {
  readonly type: 'Feature';
  readonly properties: { readonly phase: 'midcourse' | 'pitbull' | 'lost' };
  readonly geometry: {
    readonly type: 'LineString';
    readonly coordinates: [number, number][];
  };
}

interface InterceptorTrailCollection {
  readonly type: 'FeatureCollection';
  readonly features: InterceptorTrailFeature[];
}

function phaseBucket(phase: InterceptorPhase): 'midcourse' | 'pitbull' | 'lost' {
  if (phase === 'terminal_active' || phase === 'impact') return 'pitbull';
  if (phase === 'ballistic_lost') return 'lost';
  return 'midcourse';
}

function buildInterceptorTrailsGeoJson(
  flights: readonly LaunchedInterceptor[],
  currentTimeSec: number,
  showFullPreview: boolean,
): InterceptorTrailCollection {
  const features: InterceptorTrailFeature[] = [];
  for (const fl of flights) {
    if (fl.track.length < 2) continue;
    if (!showFullPreview && currentTimeSec < fl.launchTimeSec) continue;

    let currentBucket: 'midcourse' | 'pitbull' | 'lost' = phaseBucket(fl.track[0]!.phase);
    let coords: [number, number][] = [[fl.track[0]!.position.lng, fl.track[0]!.position.lat]];

    const flush = (): void => {
      if (coords.length >= 2) {
        features.push({
          type: 'Feature',
          properties: { phase: currentBucket },
          geometry: { type: 'LineString', coordinates: coords },
        });
      }
    };

    for (let i = 1; i < fl.track.length; i++) {
      const prev = fl.track[i - 1]!;
      const curr = fl.track[i]!;
      const bucket = phaseBucket(curr.phase);

      if (!showFullPreview && curr.timeSec > currentTimeSec) {
        const span = Math.max(1e-5, curr.timeSec - prev.timeSec);
        const frac = Math.min(1, Math.max(0, (currentTimeSec - prev.timeSec) / span));
        const headCoord: [number, number] = [
          prev.position.lng + (curr.position.lng - prev.position.lng) * frac,
          prev.position.lat + (curr.position.lat - prev.position.lat) * frac,
        ];
        if (bucket !== currentBucket) {
          coords.push([prev.position.lng, prev.position.lat]);
          flush();
          currentBucket = bucket;
          coords = [[prev.position.lng, prev.position.lat], headCoord];
        } else {
          coords.push(headCoord);
        }
        break;
      }

      const coord: [number, number] = [curr.position.lng, curr.position.lat];
      if (bucket !== currentBucket) {
        coords.push(coord);
        flush();
        currentBucket = bucket;
        coords = [coord];
      } else {
        coords.push(coord);
      }
    }
    flush();
  }
  return { type: 'FeatureCollection', features };
}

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
 * Pure time-indexed sample interpolation along `samples` (used for variable-speed ballistic
 * and quasi-ballistic trajectories so live playback stays 1:1 synchronized with SAM flyouts).
 */
export function interpolateSampleAtTime(
  samples: readonly PathSample[],
  timeSec: number,
): {
  readonly sample: PathSample;
  readonly position: GeoPoint;
  readonly headingDeg: number;
  readonly altitudeMsl: number;
  readonly terrainM: number;
} | null {
  const n = samples.length;
  if (n === 0) return null;
  if (n === 1) {
    const s0 = samples[0]!;
    return {
      sample: s0,
      position: s0.position,
      headingDeg: s0.headingDeg,
      altitudeMsl: s0.targetAltitudeMsl,
      terrainM: s0.terrainElevationM,
    };
  }
  const first = samples[0]!;
  const last = samples[n - 1]!;
  const clampedT = Math.min(last.timeSec, Math.max(first.timeSec, Number.isFinite(timeSec) ? timeSec : 0));
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if ((samples[mid]?.timeSec ?? 0) <= clampedT) lo = mid;
    else hi = mid;
  }
  const s0 = samples[lo]!;
  const s1 = samples[hi]!;
  const span = Math.max(1e-6, s1.timeSec - s0.timeSec);
  const t = Math.min(1, Math.max(0, (clampedT - s0.timeSec) / span));
  return {
    sample: t < 0.5 ? s0 : s1,
    position: {
      lat: s0.position.lat + (s1.position.lat - s0.position.lat) * t,
      lng: s0.position.lng + (s1.position.lng - s0.position.lng) * t,
    },
    headingDeg: t < 0.5 ? s0.headingDeg : s1.headingDeg,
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
  private otherAxes: readonly AttackAxis[] = [];
  private analysis: PathAnalysisResult | null = null;
  private salvoResult: SalvoPlaybackResult | null = null;
  private displayMode: MapDisplayMode = 'full';
  private progress = 0;

  private firstDetectMarker: Marker | null = null;
  private interceptMarker: Marker | null = null;
  private interceptFlashMarker: Marker | null = null;
  private secondaryThreatMarkers = new Map<string, { readonly marker: Marker; readonly badge: HTMLElement }>();
  private salvoPayloadMarkers = new Map<
    string,
    {
      readonly marker: Marker;
      readonly root: HTMLElement;
      readonly iconWrap: HTMLElement;
      readonly labelEl: HTMLElement;
    }
  >();
  private salvoBurstMarkers = new Map<
    string,
    { readonly marker: Marker; readonly root: HTMLElement }
  >();
  private salvoImpactMarker: {
    readonly marker: Marker;
    readonly root: HTMLElement;
    readonly badgeEl: HTMLElement;
  } | null = null;
  private lastTrailGeoJsonMs = 0;
  private interceptorMarkers = new Map<
    string,
    {
      readonly marker: Marker;
      readonly root: HTMLElement;
      readonly iconWrap: HTMLElement;
      readonly badge: HTMLElement;
    }
  >();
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
    this.updateActiveInterceptors();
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

    if (!this.map.getSource(INTERCEPTOR_TRAILS_SOURCE_ID)) {
      this.map.addSource(INTERCEPTOR_TRAILS_SOURCE_ID, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }

    if (!this.map.getLayer(INTERCEPTOR_MIDCOURSE_LAYER_ID)) {
      this.map.addLayer(
        {
          id: INTERCEPTOR_MIDCOURSE_LAYER_ID,
          type: 'line',
          source: INTERCEPTOR_TRAILS_SOURCE_ID,
          filter: ['==', ['get', 'phase'], 'midcourse'],
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#38bdf8',
            'line-width': 2.5,
            'line-opacity': 0.88,
          },
        },
        beforeId,
      );
    }

    if (!this.map.getLayer(INTERCEPTOR_PITBULL_LAYER_ID)) {
      this.map.addLayer(
        {
          id: INTERCEPTOR_PITBULL_LAYER_ID,
          type: 'line',
          source: INTERCEPTOR_TRAILS_SOURCE_ID,
          filter: ['==', ['get', 'phase'], 'pitbull'],
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#fb923c',
            'line-width': 3.2,
            'line-opacity': 0.96,
          },
        },
        beforeId,
      );
    }

    if (!this.map.getSource(SECONDARY_AXES_SOURCE_ID)) {
      this.map.addSource(SECONDARY_AXES_SOURCE_ID, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }

    if (!this.map.getLayer(SECONDARY_AXES_LINE_LAYER_ID)) {
      this.map.addLayer(
        {
          id: SECONDARY_AXES_LINE_LAYER_ID,
          type: 'line',
          source: SECONDARY_AXES_SOURCE_ID,
          filter: ['==', ['geometry-type'], 'LineString'],
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': 2.6,
            'line-opacity': 0.82,
            'line-dasharray': [5, 3],
          },
        },
        beforeId,
      );
    }

    if (!this.map.getLayer(SECONDARY_AXES_LABEL_LAYER_ID)) {
      this.map.addLayer(
        {
          id: SECONDARY_AXES_LABEL_LAYER_ID,
          type: 'symbol',
          source: SECONDARY_AXES_SOURCE_ID,
          filter: ['==', ['geometry-type'], 'Point'],
          layout: {
            'text-field': ['get', 'label'],
            'text-size': 10,
            'text-font': this.resolveStyleFont(),
            'text-offset': [0, -1.1],
            'text-allow-overlap': true,
          },
          paint: {
            'text-color': ['get', 'color'],
            'text-halo-color': '#0b0f14',
            'text-halo-width': 1.5,
          },
        },
        beforeId,
      );
    }

    if (!this.map.getLayer(INTERCEPTOR_LOST_LAYER_ID)) {
      this.map.addLayer(
        {
          id: INTERCEPTOR_LOST_LAYER_ID,
          type: 'line',
          source: INTERCEPTOR_TRAILS_SOURCE_ID,
          filter: ['==', ['get', 'phase'], 'lost'],
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#94a3b8',
            'line-width': 2,
            'line-opacity': 0.65,
            'line-dasharray': [2, 2],
          },
        },
        beforeId,
      );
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

  setDisplayMode(mode: MapDisplayMode): void {
    this.displayMode = mode;
    if (!this.styleReady || this.destroyed) return;
    const hideLabels = mode === 'clean_labels' || mode === 'cinematic';
    const vis = hideLabels ? 'none' : 'visible';
    if (this.map.getLayer(WAYPOINTS_LABEL_LAYER_ID)) {
      this.map.setLayoutProperty(WAYPOINTS_LABEL_LAYER_ID, 'visibility', vis);
    }
    if (this.map.getLayer(SECONDARY_AXES_LABEL_LAYER_ID)) {
      this.map.setLayoutProperty(SECONDARY_AXES_LABEL_LAYER_ID, 'visibility', vis);
    }
  }

  sync(
    waypoints: readonly GeoPoint[],
    analysis: PathAnalysisResult | null,
    progress01: number,
    otherAxes: readonly AttackAxis[] = [],
  ): void {
    this.waypoints = waypoints;
    this.otherAxes = otherAxes;
    this.analysis = analysis;
    this.progress = progress01;
    if (!this.styleReady || this.destroyed) {
      return;
    }
    this.applyRouteData();
    this.setDisplayMode(this.displayMode);
    this.syncEventPins();
    this.updateThreatCursor();
    this.updateSecondaryThreatCursors();
    this.updateSalvoEntities(true);
    this.updateActiveInterceptors(true);
  }

  syncSalvo(salvoResult: SalvoPlaybackResult | null, progress01: number): void {
    const changed = this.salvoResult !== salvoResult;
    this.salvoResult = salvoResult;
    this.progress = progress01;
    if (!this.styleReady || this.destroyed) {
      return;
    }
    if (changed) {
      this.rebuildSalvoMarkerPool();
    }
    this.updateThreatCursor();
    this.updateSecondaryThreatCursors();
    this.updateSalvoEntities(true);
    this.updateActiveInterceptors(true);
  }

  setProgress(progress01: number): void {
    this.progress = progress01;
    if (!this.styleReady || this.destroyed) {
      return;
    }
    this.updateThreatCursor();
    this.updateSecondaryThreatCursors();
    this.updateSalvoEntities(false);
    this.updateActiveInterceptors(false);
  }

  private clearSalvoMarkers(): void {
    for (const entry of this.salvoPayloadMarkers.values()) {
      entry.marker.remove();
    }
    this.salvoPayloadMarkers.clear();
    for (const entry of this.salvoBurstMarkers.values()) {
      entry.marker.remove();
    }
    this.salvoBurstMarkers.clear();
    if (this.salvoImpactMarker) {
      this.salvoImpactMarker.marker.remove();
      this.salvoImpactMarker = null;
    }
  }

  private rebuildSalvoMarkerPool(): void {
    this.clearSalvoMarkers();
    const salvo = this.salvoResult;
    if (!salvo) return;

    let defaultTargetEnd: GeoPoint | null = null;

    for (const payload of salvo.payloads) {
      const startPt = payload.waypoints[0];
      if (!startPt) continue;
      const endPt = payload.waypoints[payload.waypoints.length - 1] ?? startPt;
      if (!defaultTargetEnd) {
        defaultTargetEnd = endPt;
      }

      const initSample = interpolatePolylineWithBearing(payload.waypoints, 0);
      const initBearing = initSample?.bearingDeg ?? 0;

      // MapLibre root element stays strictly clean (position:absolute, zero transforms)
      const root = document.createElement('div');
      root.className = 'salvo-payload-marker';
      root.dataset['payloadId'] = payload.id;
      root.dataset['axisId'] = payload.axisId;
      root.dataset['decoy'] = payload.isDecoy ? 'true' : 'false';
      root.dataset['state'] = 'pending';

      const body = document.createElement('div');
      body.className = 'salvo-marker-body';

      const labelEl = document.createElement('span');
      labelEl.className = 'salvo-payload-label font-mono-tabular';
      labelEl.textContent = payload.label;

      const iconWrap = document.createElement('div');
      iconWrap.className = 'salvo-payload-icon';
      iconWrap.style.transform = `rotate(${initBearing.toFixed(1)}deg)`;
      iconWrap.innerHTML = payload.isDecoy
        ? '<svg viewBox="0 0 16 16" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="1.8"><polygon points="8,1.5 14.5,8 8,14.5 1.5,8"/></svg>'
        : '<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M12 2L19 20L12 16L5 20L12 2Z"/></svg>';

      body.append(labelEl, iconWrap);
      root.append(body);
      const marker = new Marker({ element: root, anchor: 'center' })
        .setLngLat([startPt.lng, startPt.lat])
        .addTo(this.map);
      this.salvoPayloadMarkers.set(payload.id, { marker, root, iconWrap, labelEl });

      // Only create an intercept burst marker for payloads that are actually intercepted
      if (
        (payload.outcome === 'intercepted' || payload.outcome === 'late_hit_keepout') &&
        payload.interceptPosition
      ) {
        const bRoot = document.createElement('div');
        bRoot.className = 'salvo-burst-marker';
        bRoot.dataset['payloadId'] = payload.id;
        bRoot.dataset['outcome'] = payload.outcome;
        bRoot.dataset['visible'] = 'false';

        const bBody = document.createElement('div');
        bBody.className = 'salvo-burst-body';
        const bRing = document.createElement('span');
        bRing.className = 'salvo-burst-ring';
        const bCore = document.createElement('span');
        bCore.className = 'salvo-burst-core';
        bCore.textContent = '×';
        bBody.append(bRing, bCore);
        bRoot.append(bBody);

        const bMarker = new Marker({ element: bRoot, anchor: 'center' })
          .setLngLat([payload.interceptPosition.lng, payload.interceptPosition.lat])
          .addTo(this.map);
        this.salvoBurstMarkers.set(payload.id, { marker: bMarker, root: bRoot });
      }
    }

    // Single aggregated target-impact pulse marker for surviving real leakers (never stacks!)
    if (defaultTargetEnd) {
      const iRoot = document.createElement('div');
      iRoot.className = 'salvo-impact-marker';
      iRoot.dataset['visible'] = 'false';

      const iBody = document.createElement('div');
      iBody.className = 'salvo-impact-body';
      const iRing = document.createElement('span');
      iRing.className = 'salvo-impact-ring';
      const iCore = document.createElement('span');
      iCore.className = 'salvo-impact-core';
      iCore.textContent = '!';
      const iBadge = document.createElement('span');
      iBadge.className = 'salvo-impact-badge font-mono-tabular';
      iBadge.textContent = 'IMPACT';

      iBody.append(iRing, iCore, iBadge);
      iRoot.append(iBody);

      const iMarker = new Marker({ element: iRoot, anchor: 'center' })
        .setLngLat([defaultTargetEnd.lng, defaultTargetEnd.lat])
        .addTo(this.map);
      this.salvoImpactMarker = { marker: iMarker, root: iRoot, badgeEl: iBadge };
    }
  }

  private updateSalvoEntities(_force: boolean): void {
    const salvo = this.salvoResult;
    if (!salvo) return;

    const currentTimeSec = Math.min(1, Math.max(0, this.progress)) * salvo.totalDurationSec;
    const isInitialPreview = this.progress <= 0.001;
    let arrivedRealLeakers = 0;
    let latestImpactPos: GeoPoint | null = null;

    for (const payload of salvo.payloads) {
      const entry = this.salvoPayloadMarkers.get(payload.id);
      if (!entry) continue;
      const burst = this.salvoBurstMarkers.get(payload.id);

      const duration = Math.max(0.1, payload.arrivalTimeSec - payload.launchTimeSec);
      const totalLenM = computeRouteLengthMeters(payload.waypoints);

      if (isInitialPreview || currentTimeSec < payload.launchTimeSec) {
        entry.root.dataset['state'] = 'pending';
        if (burst) burst.root.dataset['visible'] = 'false';
        continue;
      }

      const hitTime = payload.interceptTimeSec;
      const wasHit =
        (payload.outcome === 'intercepted' || payload.outcome === 'late_hit_keepout') &&
        hitTime !== null &&
        currentTimeSec >= hitTime;

      if (wasHit && payload.interceptPosition) {
        entry.root.dataset['state'] = payload.outcome;
        if (burst) {
          burst.marker.setLngLat([payload.interceptPosition.lng, payload.interceptPosition.lat]);
          burst.root.dataset['visible'] = 'true';
        }
        continue;
      }

      if (currentTimeSec >= payload.arrivalTimeSec) {
        // Hide individual payload marker at target to prevent overlapping pile-up
        entry.root.dataset['state'] = 'leaker';
        if (burst) burst.root.dataset['visible'] = 'false';
        if (!payload.isDecoy) {
          arrivedRealLeakers += 1;
          latestImpactPos = payload.waypoints[payload.waypoints.length - 1] ?? latestImpactPos;
        }
        continue;
      }

      // Strictly on-path interpolation: time-indexed for variable-speed ballistic profiles,
      // uniform arc-length geodesic for constant-speed aerodynamic threats.
      const relTimeSec = Math.max(0, currentTimeSec - payload.launchTimeSec);
      if (payload.trajectorySamples && payload.trajectorySamples.length >= 2) {
        const bPt = sampleTrajectoryAtTime(payload.trajectorySamples, relTimeSec);
        if (bPt) {
          entry.marker.setLngLat([bPt.position.lng, bPt.position.lat]);
          entry.iconWrap.style.transform = `rotate(${bPt.headingDeg.toFixed(1)}deg)`;
        }
      } else {
        const frac = Math.min(1, Math.max(0, relTimeSec / duration));
        const sample = interpolatePolylineWithBearing(payload.waypoints, frac * totalLenM);
        if (sample) {
          entry.marker.setLngLat([sample.position.lng, sample.position.lat]);
          entry.iconWrap.style.transform = `rotate(${sample.bearingDeg.toFixed(1)}deg)`;
        }
      }
      entry.root.dataset['state'] = 'airborne';
      if (burst) burst.root.dataset['visible'] = 'false';
    }

    if (this.salvoImpactMarker) {
      if (!isInitialPreview && arrivedRealLeakers > 0 && latestImpactPos) {
        this.salvoImpactMarker.marker.setLngLat([latestImpactPos.lng, latestImpactPos.lat]);
        this.salvoImpactMarker.badgeEl.textContent =
          arrivedRealLeakers > 1 ? `IMPACT ×${arrivedRealLeakers}` : 'IMPACT ×1';
        this.salvoImpactMarker.root.dataset['visible'] = 'true';
      } else {
        this.salvoImpactMarker.root.dataset['visible'] = 'false';
      }
    }
  }

  private updateSecondaryThreatCursors(): void {
    const activeIds = new Set<string>();
    const validOthers = this.salvoResult
      ? []
      : this.otherAxes.filter((a) => a.waypoints.length >= 2);
    if (this.progress > 0 && validOthers.length > 0 && this.waypoints.length >= 2) {
      const primaryLenM = Math.max(1, computeRouteLengthMeters(this.waypoints));
      const maxLenM = Math.max(
        primaryLenM,
        ...validOthers.map((a) => computeRouteLengthMeters(a.waypoints)),
      );
      const currentVirtualM = this.progress * maxLenM;

      for (let i = 0; i < validOthers.length; i++) {
        const ax = validOthers[i]!;
        const axLenM = Math.max(1, computeRouteLengthMeters(ax.waypoints));
        // TOT synchronization: shorter corridors launch later so all threats converge simultaneously
        const launchDelayM = Math.max(0, maxLenM - axLenM);
        const axDistM = Math.min(axLenM, Math.max(0, currentVirtualM - launchDelayM));
        const pos = interpolatePolylineAtMeters(ax.waypoints, axDistM);
        if (!pos) continue;

        activeIds.add(ax.id);
        let entry = this.secondaryThreatMarkers.get(ax.id);
        const color = SECONDARY_AXIS_COLORS[i % SECONDARY_AXIS_COLORS.length] ?? '#f59e0b';
        if (!entry) {
          const root = document.createElement('div');
          root.className = 'secondary-threat-marker';
          const body = document.createElement('div');
          body.className = 'secondary-threat-body';
          const dot = document.createElement('span');
          dot.className = 'secondary-threat-dot';
          dot.style.backgroundColor = color;
          const badge = document.createElement('span');
          badge.className = 'secondary-threat-badge font-mono-tabular';
          badge.style.borderColor = color;
          badge.style.color = color;
          badge.textContent = ax.label.slice(0, 10).toUpperCase();
          body.append(badge, dot);
          root.append(body);
          const marker = new Marker({ element: root, anchor: 'center' })
            .setLngLat([pos.lng, pos.lat])
            .addTo(this.map);
          entry = { marker, badge };
          this.secondaryThreatMarkers.set(ax.id, entry);
        } else {
          entry.marker.setLngLat([pos.lng, pos.lat]);
        }
      }
    }

    for (const [id, entry] of this.secondaryThreatMarkers.entries()) {
      if (!activeIds.has(id)) {
        entry.marker.remove();
        this.secondaryThreatMarkers.delete(id);
      }
    }
  }

  private applyRouteData(): void {
    this.ensureLayers();
    const segSource = this.map.getSource<GeoJSONSource>(ROUTE_SEGMENTS_SOURCE_ID);
    segSource?.setData(buildRouteSegmentsGeoJson(this.waypoints, this.analysis));

    const secSource = this.map.getSource<GeoJSONSource>(SECONDARY_AXES_SOURCE_ID);
    if (secSource) {
      const features: (
        | {
            readonly type: 'Feature';
            readonly properties: { readonly label: string; readonly color: string };
            readonly geometry: { readonly type: 'LineString'; readonly coordinates: [number, number][] };
          }
        | {
            readonly type: 'Feature';
            readonly properties: { readonly label: string; readonly color: string };
            readonly geometry: { readonly type: 'Point'; readonly coordinates: [number, number] };
          }
      )[] = [];
      let colorIdx = 0;
      for (const ax of this.otherAxes) {
        if (ax.waypoints.length < 2) continue;
        const color = SECONDARY_AXIS_COLORS[colorIdx % SECONDARY_AXIS_COLORS.length] ?? '#f59e0b';
        colorIdx += 1;
        features.push({
          type: 'Feature',
          properties: { label: ax.label.toUpperCase(), color },
          geometry: {
            type: 'LineString',
            coordinates: ax.waypoints.map((wp) => [wp.lng, wp.lat]),
          },
        });
        const first = ax.waypoints[0]!;
        features.push({
          type: 'Feature',
          properties: { label: ax.label.toUpperCase(), color },
          geometry: {
            type: 'Point',
            coordinates: [first.lng, first.lat],
          },
        });
      }
      secSource.setData({ type: 'FeatureCollection', features });
    }

    const wpSource = this.map.getSource<GeoJSONSource>(WAYPOINTS_SOURCE_ID);
    wpSource?.setData(buildWaypointsGeoJson(this.waypoints));
  }

  private clearInterceptorMarkers(): void {
    for (const entry of this.interceptorMarkers.values()) {
      entry.marker.remove();
    }
    this.interceptorMarkers.clear();
    if (this.interceptFlashMarker) {
      this.interceptFlashMarker.remove();
      this.interceptFlashMarker = null;
    }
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
      this.clearInterceptorMarkers();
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
      const isLate = verdict.interceptInsideKeepOut === true;
      const el = createPinMarker(
        isLate ? 'detect' : 'intercept',
        isLate ? 'LATE HIT' : 'INTERCEPT',
        isLate
          ? `${verdict.interceptDistToTargetKm?.toFixed(1) ?? verdict.interceptKm.toFixed(0)} km · INSIDE KO`
          : `${verdict.interceptKm.toFixed(0)} km · T+${(verdict.interceptTimeSec ?? 0).toFixed(0)}s`,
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
    if (this.salvoResult) {
      if (this.threatMarker) {
        this.threatMarker.remove();
        this.threatMarker = null;
        this.threatRoot = null;
        this.threatIconWrap = null;
        this.threatBadgeEl = null;
      }
      return;
    }
    const samples = this.analysis?.samples ?? [];
    const totalDur = this.analysis?.totalDurationSec ?? 0;
    const destroyedAt = this.analysis?.threatDestroyedTimeSec ?? null;
    const currentTimeSec = this.progress * totalDur;
    const isDestroyedNow = destroyedAt !== null && totalDur > 0 && currentTimeSec >= destroyedAt;
    const isBallistic =
      this.analysis?.flightProfile === 'ballistic' ||
      this.analysis?.flightProfile === 'quasi_ballistic';
    const effectiveTimeSec = isDestroyedNow ? destroyedAt : currentTimeSec;
    const effectiveProgress =
      isDestroyedNow && totalDur > 0 ? Math.min(1, destroyedAt / totalDur) : this.progress;

    const interp = isBallistic
      ? interpolateSampleAtTime(samples, effectiveTimeSec)
      : interpolateSampleAtProgress(samples, effectiveProgress);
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
    this.threatIconWrap.style.transform = `rotate(${interp.headingDeg.toFixed(1)}deg)`;

    if (isDestroyedNow) {
      this.threatRoot.dataset['state'] = 'destroyed';
      this.threatBadgeEl.textContent = `SPLASH · T+${destroyedAt.toFixed(0)}s`;
    } else {
      this.threatRoot.dataset['state'] = interp.sample.state;
      const stateTag =
        interp.sample.state === 'locked'
          ? 'LOCKED'
          : interp.sample.state === 'detected'
            ? 'DETECT'
            : 'MASKED';
      const altText =
        interp.altitudeMsl >= 10_000
          ? `${(interp.altitudeMsl / 1000).toFixed(1)}km`
          : `${Math.round(interp.altitudeMsl).toLocaleString()}m`;
      this.threatBadgeEl.textContent = `${stateTag} · ${altText}`;
    }
  }

  private updateActiveInterceptors(forceTrail = true): void {
    const trailSource = this.map.getSource<GeoJSONSource>(INTERCEPTOR_TRAILS_SOURCE_ID);
    const salvo = this.salvoResult;
    const analysis = this.analysis;
    const flights = salvo ? salvo.interceptorFlights : (analysis?.interceptorFlights ?? []);
    const totalDur = salvo ? salvo.totalDurationSec : (analysis?.totalDurationSec ?? 0);

    if (flights.length === 0 || totalDur <= 0) {
      trailSource?.setData({ type: 'FeatureCollection', features: [] });
      this.clearInterceptorMarkers();
      return;
    }

    const currentTimeSec = Math.min(1, Math.max(0, this.progress)) * totalDur;
    const showFullPreview = this.progress <= 0.001;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (forceTrail || nowMs - this.lastTrailGeoJsonMs >= 32) {
      this.lastTrailGeoJsonMs = nowMs;
      trailSource?.setData(buildInterceptorTrailsGeoJson(flights, currentTimeSec, showFullPreview));
    }

    const activeIds = new Set<string>();
    for (const fl of flights) {
      if (showFullPreview || currentTimeSec < fl.launchTimeSec || currentTimeSec > fl.endTimeSec) {
        continue;
      }
      const pts = fl.track;
      if (pts.length < 2) continue;

      let idx = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        if ((pts[i + 1]?.timeSec ?? 0) >= currentTimeSec) {
          idx = i;
          break;
        }
        idx = i;
      }
      const p0 = pts[idx]!;
      const p1 = pts[Math.min(pts.length - 1, idx + 1)]!;
      const span = Math.max(1e-5, p1.timeSec - p0.timeSec);
      const frac = Math.min(1, Math.max(0, (currentTimeSec - p0.timeSec) / span));
      const pos: GeoPoint = {
        lat: p0.position.lat + (p1.position.lat - p0.position.lat) * frac,
        lng: p0.position.lng + (p1.position.lng - p0.position.lng) * frac,
      };
      const heading =
        p0.position.lat === p1.position.lat && p0.position.lng === p1.position.lng
          ? 0
          : initialBearingDeg(p0.position, p1.position);
      const phase = p1.phase;
      const altM = Math.round(p0.altitudeMsl + (p1.altitudeMsl - p0.altitudeMsl) * frac);

      activeIds.add(fl.id);
      let entry = this.interceptorMarkers.get(fl.id);
      if (!entry) {
        const root = document.createElement('div');
        root.className = 'interceptor-marker';
        const ring = document.createElement('div');
        ring.className = 'interceptor-pitbull-ring';
        const badge = document.createElement('div');
        badge.className = 'interceptor-marker-badge font-mono-tabular';
        const iconWrap = document.createElement('div');
        iconWrap.className = 'interceptor-marker-icon';
        iconWrap.innerHTML =
          '<svg viewBox="0 0 24 24" class="w-3.5 h-3.5" fill="currentColor">' +
          '<path d="M12 2L17 20L12 16.5L7 20L12 2Z"/>' +
          '</svg>';
        root.append(ring, badge, iconWrap);
        const marker = new Marker({ element: root, anchor: 'center' })
          .setLngLat([pos.lng, pos.lat])
          .addTo(this.map);
        entry = { marker, root, iconWrap, badge };
        this.interceptorMarkers.set(fl.id, entry);
      }

      entry.marker.setLngLat([pos.lng, pos.lat]);
      entry.root.dataset['phase'] = phase;
      entry.iconWrap.style.transform = `rotate(${heading.toFixed(1)}deg)`;
      entry.badge.textContent =
        phase === 'terminal_active'
          ? `PITBULL · ${(altM / 1000).toFixed(1)}km`
          : phase === 'ballistic_lost'
            ? 'LOST LOCK'
            : `${fl.batteryLabel.slice(0, 10)} · ${(altM / 1000).toFixed(1)}km`;
    }

    for (const [id, entry] of this.interceptorMarkers.entries()) {
      if (!activeIds.has(id)) {
        entry.marker.remove();
        this.interceptorMarkers.delete(id);
      }
    }

    // Intercept Flash blast marker (single-payload mode only; multi-payload uses salvoBurstMarkers)
    const destroyedAt = salvo ? null : (analysis?.threatDestroyedTimeSec ?? null);
    const hitPos = salvo ? null : (analysis?.verdict.interceptPosition ?? null);
    const showFlash =
      !salvo && !showFullPreview && destroyedAt !== null && hitPos !== null && currentTimeSec >= destroyedAt;

    if (showFlash && hitPos) {
      if (!this.interceptFlashMarker) {
        const root = document.createElement('div');
        root.className = 'intercept-flash-marker';
        const ring = document.createElement('div');
        ring.className = 'intercept-flash-ring';
        const core = document.createElement('div');
        core.className = 'intercept-flash-core';
        const lbl = document.createElement('div');
        lbl.className = 'intercept-flash-label font-mono-tabular';
        lbl.textContent = 'INTERCEPT';
        root.append(ring, core, lbl);
        this.interceptFlashMarker = new Marker({ element: root, anchor: 'center' })
          .setLngLat([hitPos.lng, hitPos.lat])
          .addTo(this.map);
      } else {
        this.interceptFlashMarker.setLngLat([hitPos.lng, hitPos.lat]);
      }
    } else if (this.interceptFlashMarker) {
      this.interceptFlashMarker.remove();
      this.interceptFlashMarker = null;
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.clearInterceptorMarkers();
    this.clearSalvoMarkers();
    for (const entry of this.secondaryThreatMarkers.values()) {
      entry.marker.remove();
    }
    this.secondaryThreatMarkers.clear();
    this.firstDetectMarker?.remove();
    this.interceptMarker?.remove();
    this.threatMarker?.remove();
    this.firstDetectMarker = null;
    this.interceptMarker = null;
    this.threatMarker = null;
  }
}

function interpolatePolylineWithBearing(
  waypoints: readonly GeoPoint[],
  distM: number,
): { readonly position: GeoPoint; readonly bearingDeg: number } | null {
  if (waypoints.length === 0) return null;
  if (waypoints.length === 1) {
    return { position: waypoints[0]!, bearingDeg: 0 };
  }

  let accum = 0;
  let lastValidBearing = 0;

  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i]!;
    const b = waypoints[i + 1]!;
    const seg = haversineDistanceMeters(a, b);
    if (seg > 1e-3) {
      lastValidBearing = initialBearingDeg(a, b);
    }
    if (distM <= accum + seg && seg > 1e-3) {
      const f = Math.min(1, Math.max(0, (distM - accum) / seg));
      return {
        position: {
          lat: a.lat + (b.lat - a.lat) * f,
          lng: a.lng + (b.lng - a.lng) * f,
        },
        bearingDeg: lastValidBearing,
      };
    }
    accum += seg;
  }

  return {
    position: waypoints[waypoints.length - 1]!,
    bearingDeg: lastValidBearing,
  };
}

function interpolatePolylineAtMeters(
  waypoints: readonly GeoPoint[],
  distM: number,
): GeoPoint | null {
  return interpolatePolylineWithBearing(waypoints, distM)?.position ?? null;
}
