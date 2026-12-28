import { Marker, type Map as MapLibreMap } from 'maplibre-gl';
import type { GeoPoint, RadarSite, ViewshedQuality } from '../types';

export interface MarkerLayerCallbacks {
  readonly onRadarSelect: (radarId: string) => void;
  readonly onRadarMove: (radarId: string, position: GeoPoint, quality: ViewshedQuality) => void;
}

interface MarkerRecord {
  readonly marker: Marker;
  readonly root: HTMLElement;
  readonly labelEl: HTMLElement;
  readonly elevEl: HTMLElement;
  readonly dotEl: HTMLElement;
  readonly tickEl: HTMLElement;
  wasDragged: boolean;
  lastDragEmitMs: number;
}

function formatElevationBadge(radar: RadarSite, groundElevM: number | undefined): string {
  if (radar.presetId === 'iaccs_c2') {
    const dlKm = radar.datalinkRangeKm ?? 280;
    return `C2 · ${dlKm} km`;
  }
  if (radar.mountReference === 'msl') {
    return `${radar.mountHeightMeters.toLocaleString()}m MSL`;
  }
  if (groundElevM === undefined) {
    return 'DEM …';
  }
  return `${groundElevM.toLocaleString()}m DEM`;
}

/**
 * Renders draggable, clickable tactical radar site markers with live DEM elevation badges
 * and directional boresight ticks for sector radars.
 */
export class MarkerLayer {
  private readonly map: MapLibreMap;
  private readonly callbacks: MarkerLayerCallbacks;
  private readonly records = new Map<string, MarkerRecord>();
  private elevations: Readonly<Record<string, number>> = {};
  private selectedRadarId: string | null = null;

  constructor(map: MapLibreMap, callbacks: MarkerLayerCallbacks) {
    this.map = map;
    this.callbacks = callbacks;
  }

  sync(
    radars: readonly RadarSite[],
    elevations: Readonly<Record<string, number>>,
    selectedRadarId: string | null,
  ): void {
    this.elevations = elevations;
    this.selectedRadarId = selectedRadarId;

    const liveIds = new Set(radars.map((r) => r.id));
    for (const [id, record] of this.records.entries()) {
      if (!liveIds.has(id)) {
        record.marker.remove();
        this.records.delete(id);
      }
    }

    for (const radar of radars) {
      let record = this.records.get(radar.id);
      if (!record) {
        record = this.createRecord(radar);
        this.records.set(radar.id, record);
      }

      if (!record.wasDragged) {
        record.marker.setLngLat([radar.position.lng, radar.position.lat]);
      }

      const isSelected = radar.id === this.selectedRadarId;
      record.root.dataset['selected'] = isSelected ? 'true' : 'false';
      record.root.dataset['enabled'] = radar.enabled ? 'true' : 'false';
      record.root.setAttribute('aria-label', `${radar.label} radar site`);
      record.labelEl.textContent = radar.label;
      record.elevEl.textContent = formatElevationBadge(radar, this.elevations[radar.id]);
      record.dotEl.dataset['category'] =
        radar.presetId === 'awacs'
          ? 'airborne'
          : radar.presetId === 'ewr_vhf'
            ? 'ewr'
            : radar.presetId === 'iaccs_c2'
              ? 'c2'
              : 'ground';

      if (radar.sectorEnabled && radar.sectorWidthDeg < 360) {
        record.tickEl.style.display = 'block';
        record.tickEl.style.transform = `rotate(${radar.sectorAzimuthDeg}deg)`;
      } else {
        record.tickEl.style.display = 'none';
      }
    }
  }

  private createRecord(radar: RadarSite): MarkerRecord {
    const root = document.createElement('div');
    root.className = 'radar-marker';
    root.setAttribute('role', 'button');
    root.setAttribute('tabindex', '0');
    root.setAttribute('aria-label', `${radar.label} radar site`);

    const pill = document.createElement('div');
    pill.className = 'radar-marker-pill font-mono-tabular';

    const labelEl = document.createElement('span');
    labelEl.className = 'radar-marker-label';
    labelEl.textContent = radar.label;

    const elevEl = document.createElement('span');
    elevEl.className = 'radar-marker-elev';
    elevEl.textContent = formatElevationBadge(radar, this.elevations[radar.id]);

    pill.append(labelEl, elevEl);

    const hitTarget = document.createElement('div');
    hitTarget.className = 'radar-marker-hit';

    const ringEl = document.createElement('span');
    ringEl.className = 'radar-marker-ring';

    const tickEl = document.createElement('span');
    tickEl.className = 'radar-marker-tick';

    const dotEl = document.createElement('span');
    dotEl.className = 'radar-marker-dot';
    dotEl.dataset['category'] =
      radar.presetId === 'awacs'
        ? 'airborne'
        : radar.presetId === 'ewr_vhf'
          ? 'ewr'
          : 'ground';

    hitTarget.append(ringEl, tickEl, dotEl);
    root.append(pill, hitTarget);

    const marker = new Marker({
      element: root,
      anchor: 'center',
      draggable: true,
    })
      .setLngLat([radar.position.lng, radar.position.lat])
      .addTo(this.map);

    const record: MarkerRecord = {
      marker,
      root,
      labelEl,
      elevEl,
      dotEl,
      tickEl,
      wasDragged: false,
      lastDragEmitMs: 0,
    };

    marker.on('dragstart', () => {
      record.wasDragged = true;
      this.callbacks.onRadarSelect(radar.id);
    });

    marker.on('drag', () => {
      const now = performance.now();
      if (now - record.lastDragEmitMs < 85) {
        return;
      }
      record.lastDragEmitMs = now;
      const lngLat = marker.getLngLat();
      this.callbacks.onRadarMove(radar.id, { lat: lngLat.lat, lng: lngLat.lng }, 'preview');
    });

    marker.on('dragend', () => {
      const lngLat = marker.getLngLat();
      record.wasDragged = false;
      this.callbacks.onRadarMove(radar.id, { lat: lngLat.lat, lng: lngLat.lng }, 'full');
    });

    root.addEventListener('click', (event) => {
      event.stopPropagation();
      if (record.wasDragged) {
        return;
      }
      this.callbacks.onRadarSelect(radar.id);
    });

    root.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        this.callbacks.onRadarSelect(radar.id);
      }
    });

    return record;
  }

  destroy(): void {
    for (const record of this.records.values()) {
      record.marker.remove();
    }
    this.records.clear();
  }
}
