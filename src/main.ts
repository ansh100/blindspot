import './styles.css';
import { DEFAULT_HOTSPOT, HOTSPOT_MAP, HOTSPOTS } from './data';
import { MapController } from './map/mapController';
import { MarkerLayer } from './map/markerLayer';
import { OverlayLayer } from './map/overlayLayer';
import type {
  GeoPoint,
  HotspotPreset,
  RadarSite,
  TargetProfile,
  ViewshedQuality,
  ViewshedStats,
} from './types';
import { TacticalShell } from './ui/shell';
import { TerrainClient } from './workers/terrainClient';

function instantiateHotspotRadars(hotspot: HotspotPreset): RadarSite[] {
  return hotspot.radars.map((radar, idx) => ({
    ...radar,
    id: `${hotspot.id}-site-${idx}`,
  }));
}

function bootstrap(): void {
  const appRoot = document.getElementById('app');
  if (!appRoot) {
    throw new Error('Missing #app mount element');
  }

  const mapContainer = document.createElement('div');
  mapContainer.id = 'map-container';
  appRoot.append(mapContainer);

  let activeHotspot: HotspotPreset = DEFAULT_HOTSPOT;
  let radars: RadarSite[] = instantiateHotspotRadars(activeHotspot);
  let target: TargetProfile = { ...activeHotspot.defaultTarget };
  let showBrochure = true;
  let terrain3d = false;
  let selectedRadarId: string | null = radars[0]?.id ?? null;
  let latestStats: ViewshedStats | null = null;
  let statusText = 'DEM LOADING…';
  let statusTone: 'neutral' | 'computing' | 'warning' = 'computing';
  let previewTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingQuality: ViewshedQuality | null = null;

  const mapController = new MapController(mapContainer, activeHotspot);
  const map = mapController.getMap();
  const overlayLayer = new OverlayLayer(map);

  const pushShell = (skipRebuild = false): void => {
    shell.updateState(
      {
        hotspot: activeHotspot,
        radars,
        target,
        showBrochure,
        terrain3d,
        selectedRadarId,
        stats: latestStats,
        statusText,
        statusTone,
      },
      { skipRebuild },
    );
  };

  const syncMarkers = (): void => {
    markerLayer.sync(radars, latestStats?.siteGroundElevationsM ?? {}, selectedRadarId);
  };

  const dispatchViewshed = (quality: ViewshedQuality): void => {
    statusText = quality === 'preview' ? 'PREVIEW…' : 'RAYCASTING…';
    statusTone = 'computing';
    pushShell(true);
    terrainClient.computeViewshed(radars, target, quality);
  };

  const scheduleViewshed = (quality: ViewshedQuality): void => {
    if (quality === 'full') {
      if (previewTimer !== null) {
        clearTimeout(previewTimer);
        previewTimer = null;
      }
      pendingQuality = null;
      dispatchViewshed('full');
      return;
    }

    pendingQuality = 'preview';
    if (previewTimer !== null) {
      return;
    }
    previewTimer = setTimeout(() => {
      previewTimer = null;
      if (pendingQuality) {
        const nextQ = pendingQuality;
        pendingQuality = null;
        dispatchViewshed(nextQ);
      }
    }, 65);
  };

  const terrainClient = new TerrainClient({
    onProgress: (progress) => {
      if (progress.stage === 'fetching_tiles') {
        statusText = `DEM ${progress.completed}/${progress.total}`;
      } else if (progress.stage === 'raycasting') {
        statusText = `RAYCAST ${progress.completed + 1}/${progress.total}`;
      } else {
        statusText = 'COMPOSITING…';
      }
      statusTone = 'computing';
      pushShell(true);
    },
    onViewshedResult: (result) => {
      overlayLayer.updateViewshed(
        result.width,
        result.height,
        result.bounds,
        result.rgbaBuffer,
      );
      latestStats = result.stats;
      if (result.stats.tileErrors > 0) {
        statusText = `PARTIAL DEM (${result.stats.tileErrors} ERR)`;
        statusTone = 'warning';
      } else {
        statusText = `DEM z${result.stats.demZoom} · ${result.stats.computeTimeMs}ms`;
        statusTone = 'neutral';
      }
      syncMarkers();
      pushShell(true);
    },
    onError: (error) => {
      statusText = 'DEM ERROR';
      statusTone = 'warning';
      console.warn('BlindSpot worker warning:', error.message);
      pushShell(true);
    },
  });

  const markerLayer = new MarkerLayer(map, {
    onRadarSelect: (radarId) => {
      selectedRadarId = radarId;
      syncMarkers();
      pushShell(true);
    },
    onRadarMove: (radarId: string, position: GeoPoint, quality: ViewshedQuality) => {
      radars = radars.map((radar) =>
        radar.id === radarId ? { ...radar, position } : radar,
      );
      overlayLayer.updateBrochureRings(radars, target.rcsM2);
      scheduleViewshed(quality);
    },
  });

  const shell = new TacticalShell(
    appRoot,
    HOTSPOTS,
    {
      hotspot: activeHotspot,
      radars,
      target,
      showBrochure,
      terrain3d,
      selectedRadarId,
      stats: latestStats,
      statusText,
      statusTone,
    },
    {
      onSelectHotspot: (hotspotId) => {
        activeHotspot = HOTSPOT_MAP[hotspotId];
        radars = instantiateHotspotRadars(activeHotspot);
        target = { ...activeHotspot.defaultTarget };
        selectedRadarId = radars[0]?.id ?? null;
        latestStats = null;
        mapController.flyToHotspot(activeHotspot);
        overlayLayer.updateBrochureRings(radars, target.rcsM2);
        syncMarkers();
        pushShell(false);
        scheduleViewshed('full');
      },
      onTargetChange: (nextTarget, quality) => {
        const rcsChanged = nextTarget.rcsM2 !== target.rcsM2;
        target = nextTarget;
        if (rcsChanged) {
          overlayLayer.updateBrochureRings(radars, target.rcsM2);
        }
        pushShell(true);
        scheduleViewshed(quality);
      },
      onToggleBrochure: () => {
        showBrochure = !showBrochure;
        overlayLayer.setBrochureVisible(showBrochure);
        pushShell(true);
      },
      onToggle3D: () => {
        terrain3d = !terrain3d;
        mapController.setTerrain3D(terrain3d);
        pushShell(true);
      },
      onSelectRadar: (radarId) => {
        selectedRadarId = radarId;
        const found = radars.find((r) => r.id === radarId);
        if (found) {
          map.easeTo({
            center: [found.position.lng, found.position.lat],
            duration: 500,
            essential: true,
          });
        }
        syncMarkers();
        pushShell(false);
      },
    },
  );

  const unsubscribeView = mapController.onViewChange((view) => {
    shell.updateTelemetry(view);
  });

  // Immediate visual payoff on load: brochure rings, markers, and live Ladakh viewshed.
  overlayLayer.setBrochureVisible(showBrochure);
  overlayLayer.updateBrochureRings(radars, target.rcsM2);
  syncMarkers();
  dispatchViewshed('full');

  window.addEventListener(
    'beforeunload',
    () => {
      if (previewTimer !== null) {
        clearTimeout(previewTimer);
      }
      unsubscribeView();
      markerLayer.destroy();
      overlayLayer.destroy();
      terrainClient.destroy();
      mapController.destroy();
    },
    { once: true },
  );
}

bootstrap();
