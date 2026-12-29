import type { GeoJSONSource, Map as MapLibreMap, MapMouseEvent } from 'maplibre-gl';
import {
  STRATEGIC_FACTION_COLORS,
  STRATEGIC_SITES,
  type StrategicDeploymentSite,
  type StrategicFaction,
} from '../data';
import { destinationPoint } from '../physics';
import type { MapDisplayMode, StrategicTier } from '../types';

const ENVELOPES_SOURCE_ID = 'blindspot-strategic-envelopes';
const SITES_SOURCE_ID = 'blindspot-strategic-sites';
const ENVELOPE_FILL_LAYER_ID = 'blindspot-strategic-envelope-fill';
const ENVELOPE_LINE_LAYER_ID = 'blindspot-strategic-envelope-line';
const SITE_HALO_LAYER_ID = 'blindspot-strategic-site-halo';
const SITE_DOTS_LAYER_ID = 'blindspot-strategic-site-dots';
const SITE_LABELS_LAYER_ID = 'blindspot-strategic-site-labels';

export interface StrategicFilterState {
  readonly factions: Readonly<Record<StrategicFaction, boolean>>;
  readonly tiers: Readonly<Record<StrategicTier, boolean>>;
  readonly showEnvelopes: boolean;
}

export const DEFAULT_STRATEGIC_FILTERS: StrategicFilterState = {
  factions: { india: true, pakistan: true, china: true },
  tiers: {
    strategic_bmd: true,
    medium_sam: true,
    shorad_cuas: true,
    sensor_c2: true,
  },
  showEnvelopes: true,
};

function buildGeodesicRing(
  site: StrategicDeploymentSite,
  segments = 48,
): [number, number][] {
  const radiusM = Math.max(1000, site.envelopeRangeKm * 1000);
  const ring: [number, number][] = [];
  for (let i = 0; i <= segments; i++) {
    const bearing = i === segments ? 0 : (i / segments) * 360;
    const pt = destinationPoint(site.position, bearing, radiusM);
    ring.push([pt.lng, pt.lat]);
  }
  return ring;
}

function shortenSiteLabel(site: StrategicDeploymentSite): string {
  const paren = site.name.indexOf('(');
  if (paren > 0) {
    return site.name.slice(0, paren).trim();
  }
  return site.name.length > 26 ? `${site.name.slice(0, 24)}…` : site.name;
}

/**
 * Pure WebGL GeoJSON Strategic IADS Overview layer for South Asia (India · Pakistan · China WTC).
 * Renders all 40 fielded 2026 sites & range envelopes with zero boot-time DEM raycasting,
 * idempotent `style.load` re-registration, and ±14px touch-friendly site hit-testing.
 */
export class StrategicLayer {
  private readonly map: MapLibreMap;
  private readonly onSelectSite: (site: StrategicDeploymentSite | null) => void;
  private readonly siteById = new Map<string, StrategicDeploymentSite>();

  private visible = false;
  private filters: StrategicFilterState = DEFAULT_STRATEGIC_FILTERS;
  private selectedSiteId: string | null = null;
  private displayMode: MapDisplayMode = 'full';
  private destroyed = false;

  private readonly handleStyleLoad = (): void => {
    if (this.destroyed) return;
    this.ensureLayers();
    this.syncData();
    this.syncVisibility();
  };

  private readonly handleMapClick = (event: MapMouseEvent): void => {
    if (this.destroyed || !this.visible) return;
    if (!this.map.getLayer(SITE_DOTS_LAYER_ID)) return;

    // ±14px bounding box makes 390×844 touch selection accurate even across overlapping range envelopes
    const pt = event.point;
    const hitBox: [[number, number], [number, number]] = [
      [pt.x - 14, pt.y - 14],
      [pt.x + 14, pt.y + 14],
    ];
    const hits = this.map.queryRenderedFeatures(hitBox, { layers: [SITE_DOTS_LAYER_ID] });
    const first = hits[0];
    const siteId = typeof first?.properties?.['id'] === 'string' ? first.properties['id'] : null;
    if (siteId) {
      const site = this.siteById.get(siteId) ?? null;
      this.selectedSiteId = site?.id ?? null;
      this.syncData();
      this.onSelectSite(site);
    } else if (this.selectedSiteId !== null) {
      this.selectedSiteId = null;
      this.syncData();
      this.onSelectSite(null);
    }
  };

  private readonly handleMouseMove = (event: MapMouseEvent): void => {
    if (this.destroyed || !this.visible) return;
    if (!this.map.getLayer(SITE_DOTS_LAYER_ID)) return;
    const pt = event.point;
    const hits = this.map.queryRenderedFeatures(
      [
        [pt.x - 10, pt.y - 10],
        [pt.x + 10, pt.y + 10],
      ],
      { layers: [SITE_DOTS_LAYER_ID] },
    );
    this.map.getCanvas().style.cursor = hits.length > 0 ? 'pointer' : '';
  };

  constructor(
    map: MapLibreMap,
    onSelectSite: (site: StrategicDeploymentSite | null) => void,
  ) {
    this.map = map;
    this.onSelectSite = onSelectSite;
    for (const s of STRATEGIC_SITES) {
      this.siteById.set(s.id, s);
    }

    if (this.map.isStyleLoaded()) {
      this.handleStyleLoad();
    } else {
      this.map.once('load', this.handleStyleLoad);
    }
    this.map.on('style.load', this.handleStyleLoad);
    this.map.on('click', this.handleMapClick);
    this.map.on('mousemove', this.handleMouseMove);
  }

  private resolveFont(): string[] {
    const style = this.map.getStyle();
    if (style && Array.isArray(style.layers)) {
      for (const layer of style.layers) {
        if (layer.type === 'symbol' && layer.layout && 'text-font' in layer.layout) {
          const tf = layer.layout['text-font'];
          if (Array.isArray(tf) && tf.length > 0 && typeof tf[0] === 'string') {
            return tf as string[];
          }
        }
      }
    }
    return ['Noto Sans Regular'];
  }

  private ensureLayers(): void {
    if (!this.map.getStyle()) return;

    if (!this.map.getSource(ENVELOPES_SOURCE_ID)) {
      this.map.addSource(ENVELOPES_SOURCE_ID, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }
    if (!this.map.getSource(SITES_SOURCE_ID)) {
      this.map.addSource(SITES_SOURCE_ID, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }

    if (!this.map.getLayer(ENVELOPE_FILL_LAYER_ID)) {
      this.map.addLayer({
        id: ENVELOPE_FILL_LAYER_ID,
        type: 'fill',
        source: ENVELOPES_SOURCE_ID,
        layout: { visibility: 'none' },
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': 0.05,
        },
      });
    }

    if (!this.map.getLayer(ENVELOPE_LINE_LAYER_ID)) {
      this.map.addLayer({
        id: ENVELOPE_LINE_LAYER_ID,
        type: 'line',
        source: ENVELOPES_SOURCE_ID,
        layout: { visibility: 'none' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['case', ['==', ['get', 'selected'], true], 2.4, 1.3],
          'line-opacity': ['case', ['==', ['get', 'selected'], true], 0.9, 0.5],
          'line-dasharray': [3, 2],
        },
      });
    }

    if (!this.map.getLayer(SITE_HALO_LAYER_ID)) {
      this.map.addLayer({
        id: SITE_HALO_LAYER_ID,
        type: 'circle',
        source: SITES_SOURCE_ID,
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': [
            'case',
            ['==', ['get', 'selected'], true],
            15,
            ['match', ['get', 'tier'], 'strategic_bmd', 12, 'sensor_c2', 10.5, 9],
          ],
          'circle-color': ['get', 'color'],
          'circle-opacity': ['case', ['==', ['get', 'selected'], true], 0.34, 0.14],
        },
      });
    }

    if (!this.map.getLayer(SITE_DOTS_LAYER_ID)) {
      this.map.addLayer({
        id: SITE_DOTS_LAYER_ID,
        type: 'circle',
        source: SITES_SOURCE_ID,
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': [
            'match',
            ['get', 'tier'],
            'strategic_bmd',
            7.2,
            'medium_sam',
            5.8,
            'sensor_c2',
            5.8,
            4.8,
          ],
          'circle-color': ['get', 'color'],
          'circle-stroke-color': ['case', ['==', ['get', 'selected'], true], '#ffffff', '#0b0f14'],
          'circle-stroke-width': ['case', ['==', ['get', 'selected'], true], 2.5, 1.6],
        },
      });
    }

    if (!this.map.getLayer(SITE_LABELS_LAYER_ID)) {
      this.map.addLayer({
        id: SITE_LABELS_LAYER_ID,
        type: 'symbol',
        source: SITES_SOURCE_ID,
        layout: {
          visibility: 'none',
          'text-field': ['get', 'shortLabel'],
          'text-font': this.resolveFont(),
          'text-size': ['match', ['get', 'tier'], 'strategic_bmd', 10.5, 9.5],
          'text-offset': [0, 1.2],
          'text-anchor': 'top',
          'text-allow-overlap': false,
          'text-optional': true,
        },
        paint: {
          'text-color': '#e2e8f0',
          'text-halo-color': '#0b0f14',
          'text-halo-width': 1.5,
        },
      });
    }
  }

  private getFilteredSites(): readonly StrategicDeploymentSite[] {
    return STRATEGIC_SITES.filter(
      (site) => this.filters.factions[site.faction] && this.filters.tiers[site.tier],
    );
  }

  private syncData(): void {
    const envSrc = this.map.getSource<GeoJSONSource>(ENVELOPES_SOURCE_ID);
    const siteSrc = this.map.getSource<GeoJSONSource>(SITES_SOURCE_ID);
    if (!envSrc || !siteSrc) return;

    const active = this.getFilteredSites();
    const envFeatures = active.map((site) => ({
      type: 'Feature' as const,
      properties: {
        id: site.id,
        faction: site.faction,
        tier: site.tier,
        color: STRATEGIC_FACTION_COLORS[site.faction],
        selected: site.id === this.selectedSiteId,
      },
      geometry: {
        type: 'Polygon' as const,
        coordinates: [buildGeodesicRing(site)],
      },
    }));

    const siteFeatures = active.map((site) => ({
      type: 'Feature' as const,
      properties: {
        id: site.id,
        faction: site.faction,
        tier: site.tier,
        color: STRATEGIC_FACTION_COLORS[site.faction],
        shortLabel: shortenSiteLabel(site),
        selected: site.id === this.selectedSiteId,
      },
      geometry: {
        type: 'Point' as const,
        coordinates: [site.position.lng, site.position.lat],
      },
    }));

    envSrc.setData({ type: 'FeatureCollection', features: envFeatures });
    siteSrc.setData({ type: 'FeatureCollection', features: siteFeatures });
  }

  private syncVisibility(): void {
    const envVis = this.visible && this.filters.showEnvelopes ? 'visible' : 'none';
    const dotVis = this.visible ? 'visible' : 'none';
    const lblVis =
      this.visible && this.displayMode === 'full' ? 'visible' : 'none';

    const setVis = (layerId: string, vis: 'visible' | 'none'): void => {
      if (this.map.getLayer(layerId)) {
        this.map.setLayoutProperty(layerId, 'visibility', vis);
      }
    };

    setVis(ENVELOPE_FILL_LAYER_ID, envVis);
    setVis(ENVELOPE_LINE_LAYER_ID, envVis);
    setVis(SITE_HALO_LAYER_ID, dotVis);
    setVis(SITE_DOTS_LAYER_ID, dotVis);
    setVis(SITE_LABELS_LAYER_ID, lblVis);
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (!visible) {
      this.selectedSiteId = null;
      this.map.getCanvas().style.cursor = '';
    }
    this.ensureLayers();
    this.syncData();
    this.syncVisibility();
  }

  setFilters(filters: StrategicFilterState): void {
    this.filters = filters;
    this.ensureLayers();
    this.syncData();
    this.syncVisibility();
  }

  setSelectedSite(siteId: string | null): void {
    this.selectedSiteId = siteId;
    this.syncData();
  }

  setDisplayMode(mode: MapDisplayMode): void {
    this.displayMode = mode;
    this.syncVisibility();
  }

  destroy(): void {
    this.destroyed = true;
    this.map.off('style.load', this.handleStyleLoad);
    this.map.off('click', this.handleMapClick);
    this.map.off('mousemove', this.handleMouseMove);
  }
}
