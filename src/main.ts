import './styles.css';
import {
  buildAttackRouteToTarget,
  DEFAULT_HOTSPOT,
  DEFENDED_TARGET_MAP,
  findNearestOpposingOrigin,
  HOTSPOT_MAP,
  HOTSPOTS,
  THREAT_PRESETS,
} from './data';
import { MapController } from './map/mapController';
import { MarkerLayer } from './map/markerLayer';
import { OverlayLayer } from './map/overlayLayer';
import { PathLayer } from './map/pathLayer';
import { DefendedTargetLayer } from './map/targetLayer';
import {
  addRadarToState,
  addWaypointToState,
  clearWaypointsInState,
  createInitialScenarioState,
  createScenarioStateFromDecoded,
  deleteRadarFromState,
  type PlaybackSpeed,
  quickDeployDefenseForTarget,
  type RadarPatch,
  resetWaypointsToHotspotDefault,
  ScenarioStore,
  selectDefendedTargetInState,
  selectThreatPresetInState,
  switchTargetToAgl,
  undoWaypointInState,
  updateRadarInState,
  updateSimConfigInState,
} from './state/store';
import type {
  DefendedTarget,
  GeoPoint,
  MonteCarloConfig,
  TargetProfile,
  ThreatPresetId,
  ViewshedQuality,
} from './types';
import { exportTacticalCard } from './ui/cardExporter';
import { PhysicsInfoModal } from './ui/infoModal';
import { LocationSearchControl } from './ui/locationSearch';
import { PlacementBanner } from './ui/placementBanner';
import { ProfileChart } from './ui/profileChart';
import { TacticalShell } from './ui/shell';
import { ToastBanner } from './ui/toast';
import { decodeScenarioFromHash, encodeScenarioToHash } from './utils/urlState';
import { TerrainClient } from './workers/terrainClient';

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback for iOS Safari / non-secure contexts.
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.append(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const copied = document.execCommand('copy');
    textarea.remove();
    return copied;
  } catch {
    return false;
  }
}

function clearLocationHash(): void {
  if (window.location.hash.length > 0) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }
}

function resolveDefendedTarget(targetId: string | null): DefendedTarget | null {
  return targetId ? (DEFENDED_TARGET_MAP[targetId] ?? null) : null;
}

function bootstrap(): void {
  const appRoot = document.getElementById('app');
  if (!appRoot) {
    throw new Error('Missing #app mount element');
  }

  const mapContainer = document.createElement('div');
  mapContainer.id = 'map-container';
  appRoot.append(mapContainer);

  const initialDecoded = decodeScenarioFromHash(window.location.hash);
  const initialState =
    initialDecoded.kind === 'ok'
      ? createScenarioStateFromDecoded(initialDecoded.scenario)
      : createInitialScenarioState(DEFAULT_HOTSPOT);
  const initialCamera = initialDecoded.kind === 'ok' ? initialDecoded.scenario.camera : undefined;

  const store = new ScenarioStore(initialState);
  const mapController = new MapController(mapContainer, initialState.hotspot, initialCamera);
  const map = mapController.getMap();
  const overlayLayer = new OverlayLayer(map);
  const pathLayer = new PathLayer(map);
  const targetLayer = new DefendedTargetLayer(map);
  const toast = new ToastBanner();
  const infoModal = new PhysicsInfoModal();

  let lastWrittenHash = window.location.hash;
  let previewTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingQuality: ViewshedQuality | null = null;
  let pathTimer: ReturnType<typeof setTimeout> | null = null;
  let animFrameId: number | null = null;
  let lastFrameMs = 0;

  const stopPlaybackLoop = (): void => {
    if (animFrameId !== null) {
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    }
  };

  const startPlaybackLoop = (): void => {
    stopPlaybackLoop();
    lastFrameMs = performance.now();

    const tick = (nowMs: number): void => {
      const s = store.getState();
      if (!s.isPlaying || !s.pathAnalysis || s.pathAnalysis.totalDurationSec <= 0) {
        animFrameId = null;
        return;
      }

      const dtSec = Math.min(0.1, Math.max(0, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;

      const deltaProgress = (dtSec * s.playbackSpeed) / s.pathAnalysis.totalDurationSec;
      const nextProgress = Math.min(1, s.playbackProgress + deltaProgress);

      if (nextProgress >= 1) {
        store.patchState({ playbackProgress: 1, isPlaying: false });
        pathLayer.setProgress(1);
        profileChart.setProgress(1);
        animFrameId = null;
        return;
      }

      // Fast-path 60fps progress update without triggering full panel rebuilds.
      const nextState = { ...s, playbackProgress: nextProgress };
      pathLayer.setProgress(nextProgress);
      profileChart.setProgress(nextProgress);
      shell.patchPlaybackProgress(nextState);
      store.patchState({ playbackProgress: nextProgress });

      animFrameId = requestAnimationFrame(tick);
    };

    animFrameId = requestAnimationFrame(tick);
  };

  const syncDefendedTargetLayer = (): void => {
    const s = store.getState();
    targetLayer.sync(resolveDefendedTarget(s.defendedTargetId), s.simConfig.enforceKeepOut);
  };

  const syncMapVectors = (): void => {
    const s = store.getState();
    overlayLayer.updateBrochureRings(s.radars, s.target.rcsM2);
    overlayLayer.updateSectorPreview(s.radars, s.target.rcsM2, s.selectedRadarId);
    markerLayer.sync(s.radars, s.stats?.siteGroundElevationsM ?? {}, s.selectedRadarId);
    pathLayer.sync(s.waypoints, s.pathAnalysis, s.playbackProgress);
    syncDefendedTargetLayer();
  };

  const dispatchPathAnalysis = (): void => {
    const s = store.getState();
    if (s.waypoints.length < 2) {
      if (s.pathAnalysis !== null || s.pathComputing) {
        store.patchState({ pathAnalysis: null, pathComputing: false, isPlaying: false });
      }
      pathLayer.sync(s.waypoints, null, 0);
      return;
    }

    store.patchState({ pathComputing: true });
    const threat = THREAT_PRESETS[s.threatId];
    terrainClient.analyzePath(s.radars, s.target, threat, s.waypoints);
  };

  const schedulePathAnalysis = (immediate = false): void => {
    if (pathTimer !== null) {
      clearTimeout(pathTimer);
      pathTimer = null;
    }
    if (immediate) {
      dispatchPathAnalysis();
      return;
    }
    pathTimer = setTimeout(() => {
      pathTimer = null;
      dispatchPathAnalysis();
    }, 120);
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
      schedulePathAnalysis(false);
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

  const dispatchMonteCarlo = (): void => {
    const s = store.getState();
    if (s.waypoints.length < 2) {
      toast.show('Plot or Auto-Plot an attack route before simulating', {
        tone: 'warning',
        durationMs: 3600,
      });
      return;
    }
    store.patchState({
      simRunning: true,
      simProgressText: `Simulating 0/${s.simConfig.trials}…`,
    });
    terrainClient.runMonteCarlo(
      s.radars,
      s.target,
      THREAT_PRESETS[s.threatId],
      s.waypoints,
      resolveDefendedTarget(s.defendedTargetId),
      s.simConfig,
    );
  };

  const handleScrub = (progress01: number): void => {
    const clamped = Math.min(1, Math.max(0, progress01));
    stopPlaybackLoop();
    const s = store.getState();
    const next = { ...s, playbackProgress: clamped, isPlaying: false };
    pathLayer.setProgress(clamped);
    profileChart.setProgress(clamped);
    shell.patchPlaybackProgress(next);
    store.patchState({ playbackProgress: clamped, isPlaying: false });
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
    } else if (current.interactionMode.kind === 'plot_route') {
      store.setState(addWaypointToState(current, point));
      syncMapVectors();
      schedulePathAnalysis(true);
    }
  };

  const cancelInteractionMode = (): void => {
    const current = store.getState();
    if (current.interactionMode.kind !== 'idle') {
      store.patchState({ interactionMode: { kind: 'idle' } });
    }
  };

  const handleShareScenario = async (): Promise<void> => {
    const s = store.getState();
    const hash = encodeScenarioToHash({
      hotspotId: s.hotspot.id,
      customTitle: s.customTitle,
      camera: mapController.getFullCameraState(),
      showBrochure: s.showBrochure,
      target: s.target,
      radars: s.radars,
      threatId: s.threatId,
      waypoints: s.waypoints,
    });
    lastWrittenHash = hash;
    window.history.replaceState(null, '', hash);

    const shareUrl = window.location.href;
    const copied = await copyTextToClipboard(shareUrl);
    const title = s.customTitle ?? s.hotspot.name;

    const isCoarseTouch = window.matchMedia('(pointer: coarse)').matches;
    const canNativeShare = isCoarseTouch && typeof navigator.share === 'function';
    const action = canNativeShare
      ? {
          label: 'Share Sheet',
          onClick: () => {
            void navigator
              .share({
                title: `BlindSpot — ${title}`,
                text: `Inspect this terrain-masked radar coverage scenario for ${title}.`,
                url: shareUrl,
              })
              .catch(() => {
                // Ignore user cancellation
              });
          },
        }
      : undefined;

    if (copied) {
      toast.show('Scenario link copied', { tone: 'success', durationMs: 4200, action });
    } else {
      toast.show('Share URL updated in address bar', { tone: 'info', durationMs: 4500, action });
    }
  };

  const handleExportCard = async (): Promise<void> => {
    shell.setExportingCard(true);
    try {
      const result = await exportTacticalCard(map, store.getState());
      const isCoarseTouch = window.matchMedia('(pointer: coarse)').matches;
      const canShareFile =
        !result.sharedNatively &&
        isCoarseTouch &&
        typeof navigator.canShare === 'function' &&
        typeof navigator.share === 'function' &&
        navigator.canShare({ files: [result.file] });

      const action = canShareFile
        ? {
            label: 'Share PNG',
            onClick: () => {
              void navigator
                .share({
                  files: [result.file],
                  title: 'BlindSpot Tactical Card',
                })
                .catch(() => {
                  // Ignore cancellation
                });
            },
          }
        : undefined;

      toast.show(
        result.sharedNatively
          ? 'Tactical card ready to share'
          : `Tactical card exported (${result.width}×${result.height} PNG)`,
        { tone: 'success', durationMs: 4500, action },
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to capture map canvas';
      console.warn('BlindSpot export warning:', msg);
      toast.show('Card export failed — please try again', { tone: 'warning', durationMs: 4800 });
    } finally {
      shell.setExportingCard(false);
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
    onUndoWaypoint: () => {
      stopPlaybackLoop();
      store.setState(undoWaypointInState(store.getState()));
      syncMapVectors();
      schedulePathAnalysis(true);
    },
    onClearWaypoints: () => {
      stopPlaybackLoop();
      store.setState(clearWaypointsInState(store.getState()));
      syncMapVectors();
    },
    onFinishRoute: () => {
      cancelInteractionMode();
      schedulePathAnalysis(true);
    },
    onCancel: () => {
      cancelInteractionMode();
    },
  });

  const profileChart = new ProfileChart({
    onScrub: (progress01) => {
      handleScrub(progress01);
    },
    onToggleOpen: () => {
      const nextOpen = !store.getState().profileOpen;
      store.patchState({ profileOpen: nextOpen });
      if (nextOpen && !window.matchMedia('(min-width: 768px)').matches) {
        shell.collapseMobileSheet();
      }
    },
  });

  const terrainClient = new TerrainClient({
    onProgress: (progress) => {
      if (progress.channel === 'simulation') {
        store.patchState({
          simProgressText: `Simulating ${progress.completed}/${progress.total}…`,
        });
        return;
      }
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
    onPathResult: (result) => {
      store.patchState({ pathAnalysis: result.analysis, pathComputing: false });
      const s = store.getState();
      pathLayer.sync(s.waypoints, result.analysis, s.playbackProgress);
    },
    onSimulationResult: (msg) => {
      store.patchState({
        simResult: msg.result,
        simRunning: false,
        simProgressText: null,
      });
    },
    onError: (error) => {
      if (error.channel === 'simulation') {
        store.patchState({ simRunning: false, simProgressText: null });
        toast.show('Monte Carlo simulation failed — try again', { tone: 'warning' });
      } else if (error.channel === 'path') {
        store.patchState({ pathComputing: false });
      } else {
        store.patchState({ statusText: 'DEM ERROR', statusTone: 'warning' });
      }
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
        stopPlaybackLoop();
        clearLocationHash();
        lastWrittenHash = '';
        const hotspot = HOTSPOT_MAP[hotspotId];
        const prevProfileOpen = store.getState().profileOpen;
        store.setState({
          ...createInitialScenarioState(hotspot),
          profileOpen: prevProfileOpen,
        });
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
      onSelectThreat: (threatId: ThreatPresetId) => {
        stopPlaybackLoop();
        store.setState(selectThreatPresetInState(store.getState(), threatId));
        syncMapVectors();
        scheduleViewshed('full');
      },
      onTogglePlay: () => {
        const s = store.getState();
        if (!s.pathAnalysis || s.pathAnalysis.samples.length < 2) {
          return;
        }
        if (s.isPlaying) {
          stopPlaybackLoop();
          store.patchState({ isPlaying: false });
        } else {
          const startProgress = s.playbackProgress >= 0.999 ? 0 : s.playbackProgress;
          store.patchState({ isPlaying: true, playbackProgress: startProgress });
          pathLayer.setProgress(startProgress);
          profileChart.setProgress(startProgress);
          startPlaybackLoop();
        }
      },
      onRestartPlayback: () => {
        stopPlaybackLoop();
        store.patchState({ playbackProgress: 0, isPlaying: false });
        pathLayer.setProgress(0);
        profileChart.setProgress(0);
      },
      onSetPlaybackSpeed: (speed: PlaybackSpeed) => {
        store.patchState({ playbackSpeed: speed });
      },
      onScrubPlayback: (progress01: number) => {
        handleScrub(progress01);
      },
      onStartPlotRoute: () => {
        stopPlaybackLoop();
        const current = store.getState();
        if (current.interactionMode.kind === 'plot_route') {
          cancelInteractionMode();
          return;
        }
        store.patchState({
          interactionMode: { kind: 'plot_route' },
          profileOpen: false,
          isPlaying: false,
        });
        shell.collapseMobileSheet();
      },
      onResetRoute: () => {
        stopPlaybackLoop();
        store.setState(resetWaypointsToHotspotDefault(store.getState()));
        syncMapVectors();
        schedulePathAnalysis(true);
      },
      onClearRoute: () => {
        stopPlaybackLoop();
        store.setState(clearWaypointsInState(store.getState()));
        syncMapVectors();
      },
      onToggleProfile: () => {
        const nextOpen = !store.getState().profileOpen;
        store.patchState({ profileOpen: nextOpen });
        if (nextOpen && !window.matchMedia('(min-width: 768px)').matches) {
          shell.collapseMobileSheet();
        }
      },
      onSelectDefendedTarget: (targetId: string | null) => {
        store.setState(selectDefendedTargetInState(store.getState(), targetId));
        syncDefendedTargetLayer();
        const selected = resolveDefendedTarget(targetId);
        if (selected) {
          mapController.flyToPoint(selected.position, 7.2);
        }
      },
      onAutoPlotRoute: (target: DefendedTarget) => {
        stopPlaybackLoop();
        const origin = findNearestOpposingOrigin(target);
        const route = buildAttackRouteToTarget(origin, target);
        store.patchState({
          waypoints: route,
          playbackProgress: 0,
          isPlaying: false,
          simResult: null,
        });
        syncMapVectors();
        schedulePathAnalysis(true);
        const mid = route[1] ?? target.position;
        mapController.flyToPoint(mid, 6.8);
        toast.show(`Attack vector plotted: ${origin.name} → ${target.name}`, {
          tone: 'info',
          durationMs: 3800,
        });
      },
      onQuickDeployDefense: (target: DefendedTarget) => {
        store.setState(quickDeployDefenseForTarget(store.getState(), target));
        syncMapVectors();
        scheduleViewshed('full');
        toast.show(`Deployed S-400 + Akash-NG defending ${target.name}`, {
          tone: 'success',
          durationMs: 3800,
        });
      },
      onUpdateSimConfig: (patch: Partial<MonteCarloConfig>) => {
        const prevKeepOut = store.getState().simConfig.enforceKeepOut;
        store.setState(updateSimConfigInState(store.getState(), patch));
        if (patch.enforceKeepOut !== undefined && patch.enforceKeepOut !== prevKeepOut) {
          syncDefendedTargetLayer();
        }
      },
      onRandomizeSeed: () => {
        const nextSeed = Math.floor(Math.random() * 999_999) + 1;
        store.setState(updateSimConfigInState(store.getState(), { seed: nextSeed }));
      },
      onRunSimulation: () => {
        dispatchMonteCarlo();
      },
      onShare: () => {
        void handleShareScenario();
      },
      onExportCard: () => {
        void handleExportCard();
      },
      onOpenInfo: () => {
        infoModal.open();
      },
      onDesktopSidebarChange: (expanded) => {
        profileChart.setDesktopSidebarExpanded(expanded);
      },
    },
    locationSearch.toggleButton,
  );

  appRoot.append(
    locationSearch.popover,
    placementBanner.element,
    profileChart.togglePillEl,
    profileChart.drawerEl,
    toast.element,
    infoModal.element,
  );

  let prevPlayingProgressOnly = -1;
  const unsubscribeStore = store.subscribe((state) => {
    const isAnimFrameProgress =
      state.isPlaying &&
      animFrameId !== null &&
      state.playbackProgress !== prevPlayingProgressOnly;
    prevPlayingProgressOnly = state.playbackProgress;

    if (!isAnimFrameProgress) {
      shell.updateState(state);
      profileChart.update(state.pathAnalysis, state.playbackProgress, state.profileOpen);
    }

    placementBanner.update(state.interactionMode, state.radars, state.waypoints);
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
      if (infoModal.isOpen()) {
        infoModal.close();
        return;
      }
      cancelInteractionMode();
    }
  };
  window.addEventListener('keydown', handleKeydown);

  const handleHashChange = (): void => {
    const nextHash = window.location.hash;
    if (nextHash === lastWrittenHash) {
      return;
    }
    lastWrittenHash = nextHash;

    const decoded = decodeScenarioFromHash(nextHash);
    if (decoded.kind === 'none') {
      return;
    }

    stopPlaybackLoop();
    if (decoded.kind === 'corrupted') {
      const fallback = createInitialScenarioState(DEFAULT_HOTSPOT);
      store.setState(fallback);
      mapController.flyToHotspot(DEFAULT_HOTSPOT);
      overlayLayer.setBrochureVisible(fallback.showBrochure);
      syncMapVectors();
      scheduleViewshed('full');
      toast.show('Shared link was incomplete — loaded default theater', {
        tone: 'warning',
        durationMs: 5500,
      });
      return;
    }

    const restored = createScenarioStateFromDecoded(decoded.scenario);
    store.setState(restored);
    mapController.applyCameraSnapshot(decoded.scenario.camera);
    overlayLayer.setBrochureVisible(restored.showBrochure);
    syncMapVectors();
    scheduleViewshed('full');
  };
  window.addEventListener('hashchange', handleHashChange);

  // Initial visual payoff: viewshed, brochure rings, markers, defended target, and default attack vector!
  overlayLayer.setBrochureVisible(store.getState().showBrochure);
  syncMapVectors();
  profileChart.update(store.getState().pathAnalysis, 0, false);
  dispatchViewshed('full');
  dispatchPathAnalysis();

  if (initialDecoded.kind === 'corrupted') {
    toast.show('Shared link was incomplete — loaded default theater', {
      tone: 'warning',
      durationMs: 5500,
    });
  }

  window.addEventListener(
    'beforeunload',
    () => {
      stopPlaybackLoop();
      if (previewTimer !== null) {
        clearTimeout(previewTimer);
      }
      if (pathTimer !== null) {
        clearTimeout(pathTimer);
      }
      window.removeEventListener('keydown', handleKeydown);
      window.removeEventListener('hashchange', handleHashChange);
      unsubscribeStore();
      unsubscribeMapClick();
      unsubscribeView();
      toast.destroy();
      infoModal.destroy();
      profileChart.destroy();
      locationSearch.destroy();
      targetLayer.destroy();
      pathLayer.destroy();
      markerLayer.destroy();
      overlayLayer.destroy();
      terrainClient.destroy();
      mapController.destroy();
    },
    { once: true },
  );
}

bootstrap();
