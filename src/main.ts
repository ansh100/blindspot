import './styles.css';
import { DEFAULT_HOTSPOT, HOTSPOT_MAP, HOTSPOTS } from './data';
import { MapController } from './map/mapController';
import { MarkerLayer } from './map/markerLayer';
import { OverlayLayer } from './map/overlayLayer';
import {
  addRadarToState,
  createInitialScenarioState,
  deleteRadarFromState,
  type RadarPatch,
  ScenarioStore,
  switchTargetToAgl,
  updateRadarInState,
} from './state/store';
import type { GeoPoint, TargetProfile, ViewshedQuality } from './types';
import { LocationSearchControl } from './ui/locationSearch';
import { PlacementBanner } from './ui/placementBanner';
import { TacticalShell } from './ui/shell';
import { TerrainClient } from './workers/terrainClient';

function bootstrap(): void {
  const appRoot = document.getElementById('app');
  if (!appRoot) {
    throw new Error('Missing #app mount element');
  }

  const mapContainer = document.createElement('div');
  mapContainer.id = 'map-container';
  appRoot.append(mapContainer);

  const store = new ScenarioStore(createInitialScenarioState(DEFAULT_HOTSPOT));
  const mapController = new MapController(mapContainer, DEFAULT_HOTSPOT);
  const map = mapController.getMap();
  const overlayLayer = new OverlayLayer(map);

  let previewTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingQuality: ViewshedQuality | null = null;

  const syncMapVectors = (): void => {
    const s = store.getState();
    overlayLayer.updateBrochureRings(s.radars, s.target.rcsM2);
    overlayLayer.updateSectorPreview(s.radars, s.target.rcsM2, s.selectedRadarId);
    markerLayer.sync(s.radars, s.stats?.siteGroundElevationsM ?? {}, s.selectedRadarId);
  };

  const dispatchViewshed = (quality: ViewshedQuality): void => {
    const s = store.getState();
    store.patchState({
      statusText: quality === 'preview' ? 'PREVIEW…' : 'RAYCASTING…',
      statusTone: 'computing',
    });
    terrainClient.computeViewshed(s.radars, s.target, quality);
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

  const completePlacementAt = (point: GeoPoint): void => {
    const current = store.getState();
    if (current.interactionMode.kind === 'place_new') {
      store.setState(addRadarToState(current, current.interactionMode.presetId, point));
      syncMapVectors();
      shell.focusRadarEditor();
      scheduleViewshed('full');
    } else if (current.interactionMode.kind === 'reposition') {
      const moved = updateRadarInState(current, current.interactionMode.radarId, {
        position: point,
      });
      store.setState({ ...moved, interactionMode: { kind: 'idle' } });
      syncMapVectors();
      scheduleViewshed('full');
    }
  };

  const cancelInteractionMode = (): void => {
    const current = store.getState();
    if (current.interactionMode.kind !== 'idle') {
      store.patchState({ interactionMode: { kind: 'idle' } });
    }
  };

  const locationSearch = new LocationSearchControl({
    onSelectLocation: (result) => {
      shell.collapseMobileSheet();
      mapController.flyToPoint(result.position, result.suggestedZoom);
    },
  });

  const placementBanner = new PlacementBanner({
    onDropAtCenter: () => {
      completePlacementAt(mapController.getCenterPoint());
    },
    onCancel: () => {
      cancelInteractionMode();
    },
  });

  const terrainClient = new TerrainClient({
    onProgress: (progress) => {
      const text =
        progress.stage === 'fetching_tiles'
          ? `DEM ${progress.completed}/${progress.total}`
          : progress.stage === 'raycasting'
            ? `RAYCAST ${progress.completed + 1}/${progress.total}`
            : 'COMPOSITING…';
      store.patchState({ statusText: text, statusTone: 'computing' });
    },
    onViewshedResult: (result) => {
      overlayLayer.updateViewshed(
        result.width,
        result.height,
        result.bounds,
        result.rgbaBuffer,
      );
      const statusText =
        result.stats.tileErrors > 0
          ? `PARTIAL DEM (${result.stats.tileErrors} ERR)`
          : `DEM z${result.stats.demZoom} · ${result.stats.computeTimeMs}ms`;
      const statusTone = result.stats.tileErrors > 0 ? 'warning' : 'neutral';
      store.patchState({ stats: result.stats, statusText, statusTone });
      const s = store.getState();
      markerLayer.sync(s.radars, result.stats.siteGroundElevationsM, s.selectedRadarId);
    },
    onError: (error) => {
      store.patchState({ statusText: 'DEM ERROR', statusTone: 'warning' });
      console.warn('BlindSpot worker warning:', error.message);
    },
  });

  const markerLayer = new MarkerLayer(map, {
    onRadarSelect: (radarId) => {
      const current = store.getState();
      if (current.interactionMode.kind !== 'idle') {
        return;
      }
      store.patchState({ selectedRadarId: radarId });
      syncMapVectors();
      shell.focusRadarEditor();
    },
    onRadarMove: (radarId: string, position: GeoPoint, quality: ViewshedQuality) => {
      const next = updateRadarInState(store.getState(), radarId, { position });
      store.setState(next);
      syncMapVectors();
      scheduleViewshed(quality);
    },
  });

  const shell = new TacticalShell(
    appRoot,
    HOTSPOTS,
    store.getState(),
    {
      onSelectHotspot: (hotspotId) => {
        const hotspot = HOTSPOT_MAP[hotspotId];
        store.setState(createInitialScenarioState(hotspot));
        mapController.flyToHotspot(hotspot);
        overlayLayer.setBrochureVisible(true);
        syncMapVectors();
        scheduleViewshed('full');
      },
      onTargetChange: (nextTarget: TargetProfile, quality: ViewshedQuality) => {
        const rcsChanged = nextTarget.rcsM2 !== store.getState().target.rcsM2;
        store.patchState({ target: nextTarget });
        if (rcsChanged) {
          syncMapVectors();
        }
        scheduleViewshed(quality);
      },
      onToggleBrochure: () => {
        const nextShow = !store.getState().showBrochure;
        store.patchState({ showBrochure: nextShow });
        overlayLayer.setBrochureVisible(nextShow);
      },
      onToggle3D: () => {
        const next3d = !store.getState().terrain3d;
        store.patchState({ terrain3d: next3d });
        mapController.setTerrain3D(next3d);
      },
      onStartPlaceRadar: (presetId) => {
        store.patchState({ interactionMode: { kind: 'place_new', presetId } });
        shell.collapseMobileSheet();
      },
      onStartReposition: (radarId) => {
        store.patchState({
          selectedRadarId: radarId,
          interactionMode: { kind: 'reposition', radarId },
        });
        shell.collapseMobileSheet();
      },
      onSelectRadar: (radarId) => {
        store.patchState({ selectedRadarId: radarId });
        syncMapVectors();
      },
      onCenterRadar: (radarId) => {
        const site = store.getState().radars.find((r) => r.id === radarId);
        if (site) {
          mapController.flyToPoint(site.position, Math.max(map.getZoom(), 7.4));
        }
      },
      onUpdateRadar: (
        radarId: string,
        patch: RadarPatch,
        quality: ViewshedQuality,
      ) => {
        const next = updateRadarInState(store.getState(), radarId, patch);
        store.setState(next);
        syncMapVectors();
        scheduleViewshed(quality);
      },
      onDeleteRadar: (radarId) => {
        store.setState(deleteRadarFromState(store.getState(), radarId));
        syncMapVectors();
        scheduleViewshed('full');
      },
      onSwitchToAgl: () => {
        store.setState(switchTargetToAgl(store.getState()));
        scheduleViewshed('full');
      },
    },
    locationSearch.toggleButton,
  );

  appRoot.append(locationSearch.popover, placementBanner.element);

  const unsubscribeStore = store.subscribe((state) => {
    shell.updateState(state);
    placementBanner.update(state.interactionMode, state.radars);
    mapController.setCrosshairCursor(state.interactionMode.kind !== 'idle');
  });

  const unsubscribeMapClick = mapController.onMapClick((point) => {
    if (store.getState().interactionMode.kind !== 'idle') {
      completePlacementAt(point);
    }
  });

  const unsubscribeView = mapController.onViewChange((view) => {
    shell.updateTelemetry(view);
  });

  const handleKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      cancelInteractionMode();
    }
  };
  window.addEventListener('keydown', handleKeydown);

  // Immediate visual payoff on load
  overlayLayer.setBrochureVisible(store.getState().showBrochure);
  syncMapVectors();
  dispatchViewshed('full');

  window.addEventListener(
    'beforeunload',
    () => {
      if (previewTimer !== null) {
        clearTimeout(previewTimer);
      }
      window.removeEventListener('keydown', handleKeydown);
      unsubscribeStore();
      unsubscribeMapClick();
      unsubscribeView();
      locationSearch.destroy();
      markerLayer.destroy();
      overlayLayer.destroy();
      terrainClient.destroy();
      mapController.destroy();
    },
    { once: true },
  );
}

bootstrap();
