import './styles.css';
import {
  buildAttackRouteToTarget,
  DEFAULT_HOTSPOT,
  DEFENDED_TARGET_MAP,
  DEFENSE_TEMPLATES,
  findNearestOpposingOrigin,
  HOTSPOT_MAP,
  HOTSPOTS,
  STRATEGIC_CAMERA_DEFAULT,
  THREAT_PRESETS,
} from './data';
import { EwLayer } from './map/ewLayer';
import { MapController } from './map/mapController';
import { MarkerLayer } from './map/markerLayer';
import { OverlayLayer } from './map/overlayLayer';
import { PathLayer } from './map/pathLayer';
import {
  DEFAULT_STRATEGIC_FILTERS,
  type StrategicFilterState,
  StrategicLayer,
} from './map/strategicLayer';
import { DefendedTargetLayer } from './map/targetLayer';
import {
  destinationPoint,
  resolveEffectiveKeepOutKm,
  resolveKeepOutMode,
} from './physics';
import {
  addAttackAxisInState,
  addRadarToState,
  addWaypointToState,
  applyQuickPincerInState,
  clearAbBaselineInState,
  clearWaypointsInState,
  createInitialScenarioState,
  createScenarioStateFromDecoded,
  cycleMapDisplayModeInState,
  deleteRadarFromState,
  deployOptimizedCandidateInState,
  enterStrategicDrillDownInState,
  getActiveAxisWaypoints,
  getSecondaryAttackAxes,
  invalidateRoseAndOptimizer,
  isMultiPayloadSalvoActive,
  pinAbBaselineInState,
  type PlaybackSpeed,
  quickDeployDefenseForTarget,
  type RadarPatch,
  removeAttackAxisInState,
  resetWaypointsToHotspotDefault,
  ScenarioStore,
  selectAttackAxisInState,
  selectDefendedTargetInState,
  selectThreatPresetInState,
  setAllSamsEmconInState,
  setAtmosphereInState,
  setPrimaryWaypointsInState,
  setViewModeInState,
  switchTargetToAgl,
  toggleNetworkedIaccsInState,
  toggleSandboxUnlockFactionsInState,
  toggleSelfProtectionJammingInState,
  toggleTerrain3DState,
  undoWaypointInState,
  updateRadarInState,
  updateSalvoConfigInState,
  updateSimConfigInState,
  updateStandoffJammerInState,
  updateSweepConfigInState,
} from './state/store';
import type {
  AtmospherePreset,
  BearingVulnerability,
  DefendedTarget,
  DefenseTemplateId,
  EmconMode,
  GeoPoint,
  HotspotId,
  MonteCarloConfig,
  OptimizedSiteCandidate,
  RadarPresetId,
  SalvoPlaybackConfig,
  SensitivitySweepAxis,
  StandoffJammer,
  TargetProfile,
  ThreatPresetId,
  ViewshedQuality,
} from './types';
import { closeHelpPopover, isHelpPopoverOpen } from './ui/helpPopover';
import type { PhysicsInfoModal } from './ui/infoModal';
import type { ScenarioLibraryModal } from './ui/libraryModal';
import { LocationSearchControl } from './ui/locationSearch';
import { PlacementBanner } from './ui/placementBanner';
import { ProfileChart } from './ui/profileChart';
import { TacticalShell } from './ui/shell';
import type { OriginPlotChoice } from './ui/simPanel';
import { StrategicHud } from './ui/strategicHud';
import { ToastBanner } from './ui/toast';
import type { SavedScenarioRecord } from './utils/scenarioLibrary';
import { decodeCompactScenario, decodeScenarioFromHash, encodeScenarioToHash } from './utils/urlState';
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
      : createInitialScenarioState(DEFAULT_HOTSPOT, 'strategic_overview');
  const initialCamera =
    initialDecoded.kind === 'ok' ? initialDecoded.scenario.camera : STRATEGIC_CAMERA_DEFAULT;

  const store = new ScenarioStore(initialState);
  const mapController = new MapController(mapContainer, initialState.hotspot, initialCamera);
  const map = mapController.getMap();
  const overlayLayer = new OverlayLayer(map);
  const pathLayer = new PathLayer(map);
  const targetLayer = new DefendedTargetLayer(map, (candidate) => {
    handleDeployOptimizedCandidate(candidate);
  });
  let strategicFilters: StrategicFilterState = DEFAULT_STRATEGIC_FILTERS;
  let strategicHud: StrategicHud | null = null;
  const strategicLayer = new StrategicLayer(map, (site) => {
    strategicHud?.setSelectedSite(site);
  });
  const ewLayer = new EwLayer(map, {
    onJammerMove: (position: GeoPoint, quality: ViewshedQuality) => {
      store.setState(updateStandoffJammerInState(store.getState(), { position }));
      ewLayer.sync(store.getState().standoffJammer);
      scheduleViewshed(quality);
    },
  });
  const toast = new ToastBanner();
  let infoModal: PhysicsInfoModal | null = null;
  let libraryModal: ScenarioLibraryModal | null = null;

  const ensureInfoModal = async (): Promise<PhysicsInfoModal> => {
    if (infoModal) return infoModal;
    const { PhysicsInfoModal: ModalCtor } = await import('./ui/infoModal');
    infoModal = new ModalCtor();
    appRoot.append(infoModal.element);
    return infoModal;
  };

  let lastWrittenHash = window.location.hash;
  let previewTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingQuality: ViewshedQuality | null = null;
  let pathTimer: ReturnType<typeof setTimeout> | null = null;
  let salvoTimer: ReturnType<typeof setTimeout> | null = null;
  let animFrameId: number | null = null;
  let lastFrameMs = 0;

  const getPlaybackDurationSec = (s: ReturnType<typeof store.getState>): number => {
    if (s.salvoResult && s.salvoResult.totalDurationSec > 0) {
      return s.salvoResult.totalDurationSec;
    }
    return s.pathAnalysis?.totalDurationSec ?? 0;
  };

  const toLeadProfileProgress = (
    s: ReturnType<typeof store.getState>,
    globalProgress01: number,
  ): number => {
    if (!s.salvoResult || !s.pathAnalysis || s.pathAnalysis.totalDurationSec <= 0) {
      return globalProgress01;
    }
    const elapsedSec = globalProgress01 * s.salvoResult.totalDurationSec;
    return Math.min(1, Math.max(0, elapsedSec / s.pathAnalysis.totalDurationSec));
  };

  const applyTerrain3DAttr = (): void => {
    appRoot.setAttribute('data-terrain-3d', store.getState().terrain3d ? 'true' : 'false');
  };

  const applyViewMode = (): void => {
    const mode = store.getState().viewMode;
    const isOverview = mode === 'strategic_overview';
    appRoot.setAttribute('data-view-mode', mode);
    strategicLayer.setVisible(isOverview);
    strategicHud?.setVisible(isOverview);
    overlayLayer.setViewshedVisible(!isOverview);
    overlayLayer.setBrochureVisible(!isOverview && store.getState().showBrochure);
  };

  const applyMapDisplayMode = (): void => {
    const mode = store.getState().mapDisplayMode;
    appRoot.dataset['mapDisplay'] = mode;
    applyTerrain3DAttr();
    mapController.setDisplayMode(mode);
    overlayLayer.setDisplayMode(mode);
    pathLayer.setDisplayMode(mode);
    strategicLayer.setDisplayMode(mode);
  };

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
      const totalDurationSec = getPlaybackDurationSec(s);
      if (!s.isPlaying || totalDurationSec <= 0) {
        animFrameId = null;
        return;
      }

      const dtSec = Math.min(0.1, Math.max(0, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;

      const deltaProgress = (dtSec * s.playbackSpeed) / totalDurationSec;
      const nextProgress = Math.min(1, s.playbackProgress + deltaProgress);

      if (nextProgress >= 1) {
        store.patchState({ playbackProgress: 1, isPlaying: false });
        pathLayer.setProgress(1);
        profileChart.setProgress(toLeadProfileProgress(s, 1));
        animFrameId = null;
        return;
      }

      // Fast-path 60fps progress update without triggering full panel rebuilds.
      const nextState = { ...s, playbackProgress: nextProgress };
      pathLayer.setProgress(nextProgress);
      profileChart.setProgress(toLeadProfileProgress(s, nextProgress));
      shell.patchPlaybackProgress(nextState);
      store.patchState({ playbackProgress: nextProgress });

      animFrameId = requestAnimationFrame(tick);
    };

    animFrameId = requestAnimationFrame(tick);
  };

  const syncDefendedTargetLayer = (): void => {
    const s = store.getState();
    const defendedTarget = resolveDefendedTarget(s.defendedTargetId);
    const threat = THREAT_PRESETS[s.threatId];
    const mode = resolveKeepOutMode(s.simConfig.keepOutMode, s.simConfig.enforceKeepOut);
    const effectiveKm = resolveEffectiveKeepOutKm(defendedTarget, threat, mode);
    targetLayer.sync(defendedTarget, effectiveKm, mode, threat.isExpendable);
    targetLayer.syncCandidates(s.optimizerResult?.candidates ?? []);
  };

  const syncMapVectors = (): void => {
    const s = store.getState();
    if (s.viewMode === 'strategic_overview') {
      overlayLayer.updateBrochureRings([], s.target, s.atmosphere);
      overlayLayer.updateSectorPreview([], s.target, null, s.atmosphere);
      overlayLayer.updateC2Datalinks([], false);
      markerLayer.sync([], {}, null);
      pathLayer.sync([], null, 0, []);
      pathLayer.syncSalvo(null, 0);
      targetLayer.sync(null, 0, 'off', false);
      targetLayer.syncCandidates([]);
      ewLayer.sync({ ...s.standoffJammer, enabled: false });
      return;
    }
    const threat = THREAT_PRESETS[s.threatId];
    overlayLayer.updateBrochureRings(s.radars, s.target, s.atmosphere, threat);
    overlayLayer.updateSectorPreview(s.radars, s.target, s.selectedRadarId, s.atmosphere, threat);
    overlayLayer.updateC2Datalinks(s.radars, s.networkedIaccs);
    markerLayer.sync(s.radars, s.stats?.siteGroundElevationsM ?? {}, s.selectedRadarId);
    const activeWps = getActiveAxisWaypoints(s);
    const otherAxes = s.attackAxes.filter((ax) => ax.id !== s.activeAxisId);
    pathLayer.sync(activeWps, s.pathAnalysis, s.playbackProgress, otherAxes);
    pathLayer.syncSalvo(s.salvoResult, s.playbackProgress);
    syncDefendedTargetLayer();
    ewLayer.sync(s.standoffJammer);
  };

  const dispatchSalvoPlayback = (): void => {
    const s = store.getState();
    if (s.viewMode === 'strategic_overview') {
      return;
    }
    if (!isMultiPayloadSalvoActive(s) || s.waypoints.length < 2) {
      terrainClient.cancelChannel('salvo');
      if (s.salvoResult !== null || s.salvoComputing) {
        store.patchState({ salvoResult: null, salvoComputing: false });
      }
      pathLayer.syncSalvo(null, 0);
      return;
    }

    store.patchState({ salvoComputing: true });
    const threat = THREAT_PRESETS[s.threatId];
    const defendedTarget = resolveDefendedTarget(s.defendedTargetId);
    const mode = resolveKeepOutMode(s.simConfig.keepOutMode, s.simConfig.enforceKeepOut);
    const effectiveKeepOutKm = resolveEffectiveKeepOutKm(defendedTarget, threat, mode);
    terrainClient.runSalvoPlayback(
      s.radars,
      s.target,
      threat,
      s.waypoints,
      defendedTarget,
      effectiveKeepOutKm,
      s.networkedIaccs,
      s.simConfig.doctrine,
      s.salvoConfig,
      s.atmosphere,
      s.standoffJammer,
      s.selfProtectionJamming,
      getSecondaryAttackAxes(s),
      s.simConfig.seed,
    );
  };

  const scheduleSalvoPlayback = (immediate = false): void => {
    if (salvoTimer !== null) {
      clearTimeout(salvoTimer);
      salvoTimer = null;
    }
    if (immediate) {
      dispatchSalvoPlayback();
      return;
    }
    salvoTimer = setTimeout(() => {
      salvoTimer = null;
      dispatchSalvoPlayback();
    }, 150);
  };

  const dispatchPathAnalysis = (): void => {
    const s = store.getState();
    if (s.viewMode === 'strategic_overview') {
      return;
    }
    const activeWps = getActiveAxisWaypoints(s);
    const otherAxes = s.attackAxes.filter((ax) => ax.id !== s.activeAxisId);
    if (activeWps.length < 2) {
      if (s.pathAnalysis !== null || s.pathComputing) {
        store.patchState({ pathAnalysis: null, pathComputing: false, isPlaying: false });
      }
      pathLayer.sync(activeWps, null, 0, otherAxes);
      return;
    }

    store.patchState({ pathComputing: true });
    const threat = THREAT_PRESETS[s.threatId];
    const defendedTarget = resolveDefendedTarget(s.defendedTargetId);
    const mode = resolveKeepOutMode(s.simConfig.keepOutMode, s.simConfig.enforceKeepOut);
    const effectiveKeepOutKm = resolveEffectiveKeepOutKm(defendedTarget, threat, mode);
    terrainClient.analyzePath(
      s.radars,
      s.target,
      threat,
      activeWps,
      s.networkedIaccs,
      defendedTarget,
      effectiveKeepOutKm,
      s.atmosphere,
      s.standoffJammer,
      s.selfProtectionJamming,
    );
  };

  const schedulePathAnalysis = (immediate = false): void => {
    if (pathTimer !== null) {
      clearTimeout(pathTimer);
      pathTimer = null;
    }
    if (immediate) {
      dispatchPathAnalysis();
      scheduleSalvoPlayback(true);
      return;
    }
    pathTimer = setTimeout(() => {
      pathTimer = null;
      dispatchPathAnalysis();
      scheduleSalvoPlayback(false);
    }, 120);
  };

  const dispatchViewshed = (quality: ViewshedQuality): void => {
    const s = store.getState();
    if (s.viewMode === 'strategic_overview') {
      return;
    }
    store.patchState({
      statusText: quality === 'preview' ? 'PREVIEW…' : 'RAYCASTING…',
      statusTone: 'computing',
    });
    terrainClient.computeViewshed(
      s.radars,
      s.target,
      quality,
      s.atmosphere,
      THREAT_PRESETS[s.threatId],
      s.standoffJammer,
      s.selfProtectionJamming,
    );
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
      s.atmosphere,
      s.standoffJammer,
      s.selfProtectionJamming,
      getSecondaryAttackAxes(s),
    );
  };

  const dispatchSensitivitySweep = (): void => {
    const s = store.getState();
    if (s.waypoints.length < 2) {
      toast.show('Plot or Auto-Plot an attack route before running a Sensitivity Sweep', {
        tone: 'warning',
        durationMs: 3600,
      });
      return;
    }
    store.patchState({
      sweepRunning: true,
      sweepProgressText: 'Sweeping 0/8…',
    });
    const defendedTarget = resolveDefendedTarget(s.defendedTargetId);
    terrainClient.runSensitivitySweep(
      s.radars,
      s.target,
      THREAT_PRESETS[s.threatId],
      s.waypoints,
      defendedTarget,
      { ...s.simConfig, networkedIaccs: s.networkedIaccs },
      { axis: s.sweepAxis, trialsPerPoint: s.sweepTrialsPerPoint },
      s.atmosphere,
      s.standoffJammer,
      s.selfProtectionJamming,
      getSecondaryAttackAxes(s),
    );
  };

  const dispatchVulnerabilityRose = (): void => {
    const s = store.getState();
    const defendedTarget = resolveDefendedTarget(s.defendedTargetId);
    if (!defendedTarget) {
      toast.show('Select a Defended Asset before scanning 360° bearings', {
        tone: 'warning',
        durationMs: 3600,
      });
      return;
    }
    store.patchState({
      roseRunning: true,
      roseProgressText: 'Scanning 0/36…',
    });
    const mode = resolveKeepOutMode(s.simConfig.keepOutMode, s.simConfig.enforceKeepOut);
    terrainClient.computeVulnerabilityRose(
      s.radars,
      s.target,
      THREAT_PRESETS[s.threatId],
      defendedTarget,
      s.roseCorridorKm,
      mode !== 'off',
      s.networkedIaccs,
      mode,
      s.atmosphere,
      s.standoffJammer,
      s.selfProtectionJamming,
    );
  };

  const dispatchSiteOptimizer = (): void => {
    const s = store.getState();
    const defendedTarget = resolveDefendedTarget(s.defendedTargetId);
    if (!defendedTarget) {
      toast.show('Select a Defended Asset before running the Site Optimizer', {
        tone: 'warning',
        durationMs: 3600,
      });
      return;
    }
    const mode = resolveKeepOutMode(s.simConfig.keepOutMode, s.simConfig.enforceKeepOut);
    const freshBaseline =
      s.roseResult &&
      !s.roseStale &&
      s.roseResult.targetId === defendedTarget.id &&
      s.roseResult.corridorLengthKm === s.roseCorridorKm &&
      (s.roseResult.keepOutMode ?? (s.roseResult.enforceKeepOut ? 'threat_aware' : 'off')) === mode &&
      s.roseResult.networkedIaccs === s.networkedIaccs
        ? s.roseResult
        : null;

    store.patchState({
      optimizerRunning: true,
      optimizerProgressText: 'Harvesting ridges…',
    });
    terrainClient.optimizeGapFiller(
      s.radars,
      s.target,
      THREAT_PRESETS[s.threatId],
      defendedTarget,
      {
        presetId: s.optimizerPresetId,
        minRadiusKm: s.optimizerMinRadiusKm,
        maxRadiusKm: s.optimizerMaxRadiusKm,
        corridorLengthKm: s.roseCorridorKm,
        enforceKeepOut: mode !== 'off',
        keepOutMode: mode,
        networkedIaccs: s.networkedIaccs,
      },
      freshBaseline,
      s.atmosphere,
      s.standoffJammer,
      s.selfProtectionJamming,
    );
  };

  const plotRouteAlongBearing = (
    target: DefendedTarget,
    bearing: BearingVulnerability,
    corridorKm: number,
    autoRunMonteCarlo: boolean,
  ): void => {
    stopPlaybackLoop();
    const midpoint = destinationPoint(target.position, bearing.bearingDeg, (corridorKm * 1000) / 2);
    const route: GeoPoint[] = [bearing.startPoint, midpoint, target.position];
    store.setState(setPrimaryWaypointsInState(store.getState(), route));
    syncMapVectors();
    schedulePathAnalysis(true);
    mapController.flyToPoint(midpoint, 6.8);
    if (autoRunMonteCarlo) {
      dispatchMonteCarlo();
    }
  };

  const handleDeployOptimizedCandidate = (candidate: OptimizedSiteCandidate): void => {
    store.setState(deployOptimizedCandidateInState(store.getState(), candidate));
    syncMapVectors();
    scheduleViewshed('full');
    toast.show(
      `Deployed #${candidate.rank} ${candidate.label} (${Math.round(candidate.elevationM).toLocaleString()} m DEM) — Re-scan 360° Rose to confirm`,
      {
        tone: 'success',
        durationMs: 4600,
      },
    );
  };

  const handleScrub = (progress01: number): void => {
    const clamped = Math.min(1, Math.max(0, progress01));
    stopPlaybackLoop();
    const s = store.getState();
    const next = { ...s, playbackProgress: clamped, isPlaying: false };
    pathLayer.setProgress(clamped);
    profileChart.setProgress(toLeadProfileProgress(s, clamped));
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
      networkedIaccs: s.networkedIaccs,
      atmosphere: s.atmosphere,
      standoffJammer: s.standoffJammer,
      selfProtectionJamming: s.selfProtectionJamming,
      seadArmCount: s.simConfig.seadArmCount,
      secondaryAxes: getSecondaryAttackAxes(s),
      totWindowSec: s.simConfig.totWindowSec,
      sandboxUnlockFactions: s.sandboxUnlockFactions,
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
      const { exportTacticalCard } = await import('./ui/cardExporter');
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
      if (progress.channel === 'rose') {
        const roseText =
          progress.stage === 'fetching_tiles'
            ? `DEM ${progress.completed}/${progress.total}…`
            : `Scanning ${progress.completed}/${progress.total}…`;
        store.patchState({ roseProgressText: roseText });
        return;
      }
      if (progress.channel === 'optimizer') {
        const optText =
          progress.stage === 'fetching_tiles'
            ? `DEM ${progress.completed}/${progress.total}…`
            : `Scoring ${progress.completed}/${progress.total}…`;
        store.patchState({ optimizerProgressText: optText });
        return;
      }
      if (progress.channel === 'sweep') {
        store.patchState({
          sweepProgressText: `Sweeping ${progress.completed}/${progress.total}…`,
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
      pathLayer.sync(
        getActiveAxisWaypoints(s),
        result.analysis,
        s.playbackProgress,
        s.attackAxes.filter((ax) => ax.id !== s.activeAxisId),
      );
    },
    onSimulationResult: (msg) => {
      store.patchState({
        simResult: msg.result,
        simStale: false,
        simRunning: false,
        simProgressText: null,
      });
    },
    onRoseResult: (msg) => {
      store.patchState({
        roseResult: msg.result,
        roseStale: false,
        roseRunning: false,
        roseProgressText: null,
      });
    },
    onOptimizerResult: (msg) => {
      store.patchState({
        optimizerResult: msg.result,
        optimizerRunning: false,
        optimizerProgressText: null,
      });
      targetLayer.syncCandidates(msg.result.candidates);
      const top = msg.result.candidates[0];
      if (top) {
        toast.show(
          `Found Top-${msg.result.candidates.length} ridge sites — #1 closes +${top.blindBearingsClosed} blind corridors`,
          { tone: 'success', durationMs: 4400 },
        );
      } else if (msg.result.message) {
        toast.show(msg.result.message, { tone: 'info', durationMs: 4200 });
      }
    },
    onSweepResult: (msg) => {
      store.patchState({
        sweepResult: msg.result,
        sweepStale: false,
        sweepRunning: false,
        sweepProgressText: null,
      });
    },
    onSalvoResult: (msg) => {
      store.patchState({
        salvoResult: msg.result,
        salvoComputing: false,
      });
      const s = store.getState();
      pathLayer.syncSalvo(msg.result, s.playbackProgress);
    },
    onError: (error) => {
      if (error.channel === 'simulation') {
        store.patchState({ simRunning: false, simProgressText: null });
        toast.show('Monte Carlo simulation failed — try again', { tone: 'warning' });
      } else if (error.channel === 'sweep') {
        store.patchState({ sweepRunning: false, sweepProgressText: null });
        toast.show('Sensitivity sweep failed — try again', { tone: 'warning' });
      } else if (error.channel === 'salvo') {
        store.patchState({ salvoComputing: false });
        toast.show('Multi-payload salvo calculation failed — try again', { tone: 'warning' });
      } else if (error.channel === 'rose') {
        store.patchState({ roseRunning: false, roseProgressText: null });
        toast.show('360° Vulnerability Rose scan failed — try again', { tone: 'warning' });
      } else if (error.channel === 'optimizer') {
        store.patchState({ optimizerRunning: false, optimizerProgressText: null });
        toast.show('Gap-Filler Site Optimizer failed — try again', { tone: 'warning' });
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

  let starterStudies: readonly SavedScenarioRecord[] = [];
  let userLibraryRecords: readonly SavedScenarioRecord[] = [];
  let libraryInitialized = false;

  const applyLibraryRecord = (record: SavedScenarioRecord): void => {
    const decodedRes = decodeCompactScenario(record.compact);
    if (decodedRes.kind !== 'ok') {
      toast.show('Could not load scenario — data corrupted', { tone: 'warning' });
      return;
    }
    stopPlaybackLoop();
    terrainClient.cancelChannel('path');
    terrainClient.cancelChannel('salvo');
    terrainClient.cancelChannel('simulation');
    terrainClient.cancelChannel('rose');
    terrainClient.cancelChannel('optimizer');
    terrainClient.cancelChannel('sweep');

    const prevProfileOpen = store.getState().profileOpen;
    let nextState = createScenarioStateFromDecoded(decodedRes.scenario);
    nextState = {
      ...nextState,
      defendedTargetId: record.defendedTargetId ?? nextState.defendedTargetId,
      profileOpen: prevProfileOpen,
    };
    if (record.simOverrides) {
      nextState = updateSimConfigInState(nextState, record.simOverrides);
    }
    store.setState(nextState);
    applyViewMode();
    applyTerrain3DAttr();
    mapController.applyCameraSnapshot(decodedRes.scenario.camera);
    overlayLayer.setBrochureVisible(nextState.showBrochure);
    syncMapVectors();
    scheduleViewshed('full');
    toast.show(`Loaded "${record.title}"`, { tone: 'success', durationMs: 3400 });
  };

  const ensureLibraryModal = async (): Promise<ScenarioLibraryModal> => {
    if (libraryModal && libraryInitialized) {
      return libraryModal;
    }
    const [modalMod, libMod, exportMod] = await Promise.all([
      import('./ui/libraryModal'),
      import('./utils/scenarioLibrary'),
      import('./utils/dataExporter'),
    ]);
    starterStudies = libMod.buildStarterStudies();
    userLibraryRecords = libMod.loadUserLibrary();
    libraryInitialized = true;

    const modal = new modalMod.ScenarioLibraryModal({
      onSaveCurrent: (title, notes) => {
        const rec = libMod.createLibraryRecordFromState(
          store.getState(),
          mapController.getFullCameraState(),
          title,
          notes,
        );
        const next = [rec, ...userLibraryRecords];
        const res = libMod.saveUserLibrary(next);
        if (!res.ok) {
          toast.show(res.error ?? 'Failed to save scenario', { tone: 'warning' });
          return;
        }
        userLibraryRecords = next;
        modal.renderLists(userLibraryRecords, starterStudies);
        toast.show(`Saved "${rec.title}" to local library`, { tone: 'success', durationMs: 3200 });
      },
      onLoadRecord: (rec) => {
        applyLibraryRecord(rec);
      },
      onRenameRecord: (id, newTitle) => {
        const next = libMod.renameLibraryRecord(userLibraryRecords, id, newTitle);
        const res = libMod.saveUserLibrary(next);
        if (!res.ok) {
          toast.show(res.error ?? 'Failed to rename scenario', { tone: 'warning' });
          return;
        }
        userLibraryRecords = next;
        modal.renderLists(userLibraryRecords, starterStudies);
      },
      onDuplicateRecord: (id) => {
        const next = libMod.duplicateLibraryRecord(userLibraryRecords, id);
        const res = libMod.saveUserLibrary(next);
        if (!res.ok) {
          toast.show(res.error ?? 'Failed to duplicate scenario', { tone: 'warning' });
          return;
        }
        userLibraryRecords = next;
        modal.renderLists(userLibraryRecords, starterStudies);
      },
      onDeleteRecord: (id) => {
        const next = libMod.deleteLibraryRecord(userLibraryRecords, id);
        libMod.saveUserLibrary(next);
        userLibraryRecords = next;
        modal.renderLists(userLibraryRecords, starterStudies);
        toast.show('Removed scenario from library', { tone: 'info', durationMs: 2600 });
      },
      onExportLibrary: () => {
        exportMod.downloadTextBlob(
          libMod.exportLibraryJson(userLibraryRecords),
          'blindspot-library.json',
          'application/json;charset=utf-8',
        );
        toast.show(`Exported ${userLibraryRecords.length} saved scenarios`, {
          tone: 'success',
          durationMs: 3000,
        });
      },
      onImportLibrary: (jsonText) => {
        const imp = libMod.importLibraryJson(userLibraryRecords, jsonText);
        if (!imp.ok) {
          toast.show(imp.error ?? 'Invalid library JSON', { tone: 'warning' });
          return;
        }
        const res = libMod.saveUserLibrary(imp.records);
        if (!res.ok) {
          toast.show(res.error ?? 'Storage quota exceeded on import', { tone: 'warning' });
          return;
        }
        userLibraryRecords = imp.records;
        modal.renderLists(userLibraryRecords, starterStudies);
        toast.show(`Imported ${imp.importedCount} scenario${imp.importedCount === 1 ? '' : 's'}`, {
          tone: 'success',
          durationMs: 3400,
        });
      },
    });
    modal.renderLists(userLibraryRecords, starterStudies);
    appRoot.append(modal.element);
    libraryModal = modal;
    return modal;
  };

  const shell = new TacticalShell(
    appRoot,
    HOTSPOTS,
    store.getState(),
    {
      onSelectHotspot: (hotspotId) => {
        stopPlaybackLoop();
        terrainClient.cancelChannel('path');
        terrainClient.cancelChannel('salvo');
        terrainClient.cancelChannel('simulation');
        terrainClient.cancelChannel('rose');
        terrainClient.cancelChannel('optimizer');
        terrainClient.cancelChannel('sweep');
        clearLocationHash();
        lastWrittenHash = '';
        const hotspot = HOTSPOT_MAP[hotspotId];
        const prevProfileOpen = store.getState().profileOpen;
        const prevDisplayMode = store.getState().mapDisplayMode;
        const prevTerrain3d = store.getState().terrain3d;
        store.setState({
          ...createInitialScenarioState(hotspot, 'tactical'),
          profileOpen: prevProfileOpen,
          mapDisplayMode: prevDisplayMode,
          terrain3d: prevTerrain3d,
        });
        applyViewMode();
        mapController.flyToHotspot(hotspot);
        overlayLayer.setBrochureVisible(true);
        applyMapDisplayMode();
        syncMapVectors();
        scheduleViewshed('full');
      },
      onTargetChange: (nextTarget: TargetProfile, quality: ViewshedQuality) => {
        const current = store.getState();
        const rcsChanged = nextTarget.rcsM2 !== current.target.rcsM2;
        store.setState(invalidateRoseAndOptimizer({ ...current, target: nextTarget }));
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
        const nextState = toggleTerrain3DState(store.getState());
        store.setState(nextState);
        applyTerrain3DAttr();
        mapController.setTerrain3D(nextState.terrain3d);
      },
      onToggleStrategicOverview: () => {
        const cur = store.getState();
        if (cur.viewMode === 'tactical') {
          stopPlaybackLoop();
          terrainClient.cancelChannel('viewshed');
          terrainClient.cancelChannel('path');
          terrainClient.cancelChannel('salvo');
          store.setState(setViewModeInState(cur, 'strategic_overview'));
          applyViewMode();
          syncMapVectors();
          map.flyTo({
            center: [STRATEGIC_CAMERA_DEFAULT.center.lng, STRATEGIC_CAMERA_DEFAULT.center.lat],
            zoom: STRATEGIC_CAMERA_DEFAULT.zoom,
            pitch: cur.terrain3d ? 48 : 0,
            bearing: 0,
            duration: 950,
            essential: true,
          });
        } else {
          store.setState(setViewModeInState(cur, 'tactical'));
          applyViewMode();
          mapController.flyToHotspot(cur.hotspot);
          syncMapVectors();
          dispatchViewshed('full');
          dispatchPathAnalysis();
        }
      },
      onCycleMapDisplayMode: () => {
        store.setState(cycleMapDisplayModeInState(store.getState()));
        applyMapDisplayMode();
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
        const keys = Object.keys(patch) as (keyof RadarPatch)[];
        const labelOnly = keys.length > 0 && keys.every((k) => k === 'label');
        if (labelOnly) {
          markerLayer.sync(next.radars, next.stats?.siteGroundElevationsM ?? {}, next.selectedRadarId);
          return;
        }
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
      onToggleSandboxUnlock: () => {
        const next = toggleSandboxUnlockFactionsInState(store.getState());
        store.setState(next);
        toast.show(
          next.sandboxUnlockFactions
            ? 'Sandbox Unlock ON — all faction SAM presets unlocked'
            : 'Faction Lock ON — SAM placement restricted to defending operator',
          { tone: 'info', durationMs: 3200 },
        );
      },
      onSelectThreat: (threatId: ThreatPresetId) => {
        stopPlaybackLoop();
        store.setState(selectThreatPresetInState(store.getState(), threatId));
        syncMapVectors();
        scheduleViewshed('full');
      },
      onTogglePlay: () => {
        const s = store.getState();
        if (getPlaybackDurationSec(s) <= 0) {
          return;
        }
        if (s.isPlaying) {
          stopPlaybackLoop();
          store.patchState({ isPlaying: false });
        } else {
          const startProgress = s.playbackProgress >= 0.999 ? 0 : s.playbackProgress;
          store.patchState({ isPlaying: true, playbackProgress: startProgress });
          pathLayer.setProgress(startProgress);
          profileChart.setProgress(toLeadProfileProgress(s, startProgress));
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
        terrainClient.cancelChannel('simulation');
        store.setState(resetWaypointsToHotspotDefault(store.getState()));
        syncMapVectors();
        schedulePathAnalysis(true);
      },
      onClearRoute: () => {
        stopPlaybackLoop();
        terrainClient.cancelChannel('path');
        terrainClient.cancelChannel('salvo');
        terrainClient.cancelChannel('simulation');
        store.setState({
          ...clearWaypointsInState(store.getState()),
          salvoResult: null,
          salvoComputing: false,
          simRunning: false,
          simProgressText: null,
        });
        syncMapVectors();
      },
      onToggleProfile: () => {
        const nextOpen = !store.getState().profileOpen;
        store.patchState({ profileOpen: nextOpen });
        if (nextOpen && !window.matchMedia('(min-width: 768px)').matches) {
          shell.collapseMobileSheet();
        }
      },
      onSelectAxis: (axisId: string) => {
        stopPlaybackLoop();
        store.setState(selectAttackAxisInState(store.getState(), axisId));
        syncMapVectors();
        schedulePathAnalysis(true);
      },
      onAddAxis: () => {
        stopPlaybackLoop();
        store.setState(addAttackAxisInState(store.getState()));
        syncMapVectors();
        shell.collapseMobileSheet();
        toast.show('Tap the map to plot waypoints for the new strike axis', {
          tone: 'info',
          durationMs: 3400,
        });
      },
      onRemoveAxis: (axisId: string) => {
        stopPlaybackLoop();
        store.setState(removeAttackAxisInState(store.getState(), axisId));
        syncMapVectors();
        schedulePathAnalysis(true);
      },
      onQuickPincer: (axisCount: 2 | 3) => {
        stopPlaybackLoop();
        store.setState(applyQuickPincerInState(store.getState(), axisCount));
        syncMapVectors();
        schedulePathAnalysis(true);
        toast.show(
          axisCount === 2
            ? 'Generated 2-Axis 180° Coordinated Pincer Raid'
            : 'Generated 3-Axis 120° Converging Pincer Raid',
          { tone: 'success', durationMs: 3600 },
        );
      },
      onUpdateSalvoConfig: (patch: Partial<SalvoPlaybackConfig>) => {
        stopPlaybackLoop();
        const next = updateSalvoConfigInState(store.getState(), patch);
        store.setState({ ...next, playbackProgress: 0, isPlaying: false });
        pathLayer.setProgress(0);
        profileChart.setProgress(0);
        scheduleSalvoPlayback(true);
      },
      onSelectDefendedTarget: (targetId: string | null) => {
        terrainClient.cancelChannel('simulation');
        terrainClient.cancelChannel('rose');
        terrainClient.cancelChannel('optimizer');
        terrainClient.cancelChannel('sweep');
        const prevRadars = store.getState().radars;
        const nextState = {
          ...selectDefendedTargetInState(store.getState(), targetId),
          simRunning: false,
          simProgressText: null,
          sweepRunning: false,
          sweepProgressText: null,
          roseRunning: false,
          roseProgressText: null,
          optimizerRunning: false,
          optimizerProgressText: null,
        };
        store.setState(nextState);
        syncMapVectors();
        if (nextState.radars !== prevRadars) {
          scheduleViewshed('full');
        } else {
          schedulePathAnalysis(true);
        }
        const selected = resolveDefendedTarget(targetId);
        if (selected) {
          mapController.flyToPoint(selected.position, 7.2);
        }
      },
      onPlotOriginChoice: (target: DefendedTarget, choice: OriginPlotChoice) => {
        const s = store.getState();
        if (choice.kind === 'worst_blind') {
          const rose = s.roseResult;
          if (!rose || s.roseStale || rose.targetId !== target.id) {
            dispatchVulnerabilityRose();
            toast.show('Scanning 360° Vulnerability Rose to find worst blind corridor…', {
              tone: 'info',
              durationMs: 3600,
            });
            return;
          }
          const worst =
            rose.bearings.find((b) => b.bearingDeg === rose.worstBearingDeg) ??
            rose.bearings.find((b) => b.status === 'blind') ??
            rose.bearings[0];
          if (worst) {
            plotRouteAlongBearing(target, worst, rose.corridorLengthKm, false);
            toast.show(
              `Plotted worst corridor: ${String(worst.bearingDeg).padStart(3, '0')}° → ${target.name}`,
              { tone: 'info', durationMs: 3800 },
            );
          }
          return;
        }

        stopPlaybackLoop();
        const origin =
          choice.kind === 'specific_base'
            ? (DEFENDED_TARGET_MAP[choice.baseId] ?? findNearestOpposingOrigin(target))
            : findNearestOpposingOrigin(target);
        const route = buildAttackRouteToTarget(origin, target);
        store.setState(setPrimaryWaypointsInState(store.getState(), route));
        syncMapVectors();
        schedulePathAnalysis(true);
        const mid = route[1] ?? target.position;
        mapController.flyToPoint(mid, 6.8);
        toast.show(`Attack vector plotted: ${origin.name} → ${target.name}`, {
          tone: 'info',
          durationMs: 3800,
        });
      },
      onQuickDeployDefense: (target: DefendedTarget, templateId: DefenseTemplateId) => {
        const nextState = quickDeployDefenseForTarget(store.getState(), target, templateId);
        store.setState(nextState);
        syncMapVectors();
        scheduleViewshed('full');
        const label = DEFENSE_TEMPLATES[nextState.defenseTemplate].toastLabel;
        toast.show(`Deployed ${label} defending ${target.name}`, {
          tone: 'success',
          durationMs: 3800,
        });
      },
      onSelectDefenseTemplate: (templateId: DefenseTemplateId) => {
        store.patchState({ defenseTemplate: templateId });
      },
      onToggleNetworkedIaccs: () => {
        const nextState = toggleNetworkedIaccsInState(store.getState());
        store.setState(nextState);
        syncMapVectors();
        schedulePathAnalysis(true);
        toast.show(
          nextState.networkedIaccs
            ? 'IACCS Engage-on-Remote ON — sensors can cue masked SAMs'
            : 'Autonomous SAM mode — organic radar LOS required',
          { tone: 'info', durationMs: 3200 },
        );
      },
      onSetAtmosphere: (atmosphere: AtmospherePreset) => {
        const nextState = setAtmosphereInState(store.getState(), atmosphere);
        if (nextState === store.getState()) {
          return;
        }
        store.setState(nextState);
        syncMapVectors();
        scheduleViewshed('full');
      },
      onUpdateStandoffJammer: (
        patch: Partial<StandoffJammer> & { readonly autoAimTarget?: boolean },
        quality: ViewshedQuality,
      ) => {
        store.setState(updateStandoffJammerInState(store.getState(), patch));
        ewLayer.sync(store.getState().standoffJammer);
        scheduleViewshed(quality);
      },
      onToggleSelfProtectionJamming: () => {
        store.setState(toggleSelfProtectionJammingInState(store.getState()));
        scheduleViewshed('full');
      },
      onSetAllSamsEmcon: (mode: EmconMode) => {
        store.setState(setAllSamsEmconInState(store.getState(), mode));
        syncMapVectors();
        schedulePathAnalysis(true);
        toast.show(
          mode === 'ambush'
            ? 'All ground SAMs set to EMCON Ambush (RF-silent until 65% range)'
            : 'All ground SAMs set to Always-On emissions',
          { tone: 'info', durationMs: 3200 },
        );
      },
      onSetRoseCorridorKm: (km: number) => {
        const current = store.getState();
        if (current.roseCorridorKm === km) {
          return;
        }
        store.setState(invalidateRoseAndOptimizer({ ...current, roseCorridorKm: km }));
      },
      onRunVulnerabilityRose: () => {
        dispatchVulnerabilityRose();
      },
      onSelectRoseBearing: (bearing: BearingVulnerability) => {
        const s = store.getState();
        const defendedTarget = resolveDefendedTarget(s.defendedTargetId);
        if (!defendedTarget) {
          return;
        }
        const corridorKm = s.roseResult?.corridorLengthKm ?? s.roseCorridorKm;
        plotRouteAlongBearing(defendedTarget, bearing, corridorKm, true);
        toast.show(
          `Plotted ${String(bearing.bearingDeg).padStart(3, '0')}° inbound corridor & running Monte Carlo…`,
          { tone: 'info', durationMs: 3400 },
        );
      },
      onSetOptimizerPreset: (presetId: RadarPresetId) => {
        store.patchState({ optimizerPresetId: presetId, optimizerResult: null });
      },
      onRunSiteOptimizer: () => {
        dispatchSiteOptimizer();
      },
      onDeployOptimizedCandidate: (candidate: OptimizedSiteCandidate) => {
        handleDeployOptimizedCandidate(candidate);
      },
      onUpdateSimConfig: (patch: Partial<MonteCarloConfig>) => {
        const prev = store.getState().simConfig;
        const prevMode = resolveKeepOutMode(prev.keepOutMode, prev.enforceKeepOut);
        const nextState = updateSimConfigInState(store.getState(), patch);
        const nextMode = resolveKeepOutMode(
          nextState.simConfig.keepOutMode,
          nextState.simConfig.enforceKeepOut,
        );
        store.setState(nextState);
        if (nextMode !== prevMode) {
          syncDefendedTargetLayer();
          schedulePathAnalysis(true);
        } else if (
          (patch.doctrine !== undefined && patch.doctrine !== prev.doctrine) ||
          (patch.seed !== undefined && patch.seed !== prev.seed)
        ) {
          scheduleSalvoPlayback(true);
        }
      },
      onRandomizeSeed: () => {
        const nextSeed = Math.floor(Math.random() * 999_999) + 1;
        store.setState(updateSimConfigInState(store.getState(), { seed: nextSeed }));
      },
      onRunSimulation: () => {
        dispatchMonteCarlo();
      },
      onPinBaseline: () => {
        const next = pinAbBaselineInState(store.getState());
        store.setState(next);
        if (next.abBaseline) {
          toast.show(
            `Pinned Baseline A (Seed #${next.abBaseline.seed}: ${next.abBaseline.configTag})`,
            { tone: 'info', durationMs: 3600 },
          );
        }
      },
      onClearBaseline: () => {
        store.setState(clearAbBaselineInState(store.getState()));
      },
      onCompareBaselineSameSeed: () => {
        const s = store.getState();
        if (!s.abBaseline) {
          dispatchMonteCarlo();
          return;
        }
        if ((s.simConfig.seed >>> 0) !== (s.abBaseline.seed >>> 0)) {
          store.setState(updateSimConfigInState(s, { seed: s.abBaseline.seed }));
        }
        dispatchMonteCarlo();
      },
      onUpdateSweepConfig: (patch: {
        readonly axis?: SensitivitySweepAxis;
        readonly trialsPerPoint?: number;
      }) => {
        store.setState(updateSweepConfigInState(store.getState(), patch));
      },
      onRunSensitivitySweep: () => {
        dispatchSensitivitySweep();
      },
      onExportCsv: () => {
        void import('./utils/dataExporter').then((exp) => {
          const s = store.getState();
          if (s.sweepResult) {
            exp.downloadTextBlob(exp.buildSweepCsv(s), 'blindspot-sweep.csv', 'text/csv;charset=utf-8');
            toast.show(`Exported blindspot-sweep.csv (${s.sweepResult.points.length} pts)`, {
              tone: 'success',
              durationMs: 3000,
            });
          } else {
            exp.downloadTextBlob(exp.buildTrialsCsv(s), 'blindspot-trials.csv', 'text/csv;charset=utf-8');
            toast.show(
              `Exported blindspot-trials.csv (${s.simResult?.trialRecords?.length ?? 0} trials)`,
              { tone: 'success', durationMs: 3000 },
            );
          }
        });
      },
      onExportJson: () => {
        void import('./utils/dataExporter').then((exp) => {
          const s = store.getState();
          exp.downloadTextBlob(
            exp.buildStudyReportJson(s),
            'blindspot-report.json',
            'application/json;charset=utf-8',
          );
          toast.show('Exported blindspot-report.json', { tone: 'success', durationMs: 3000 });
        });
      },
      onExportGeoJson: () => {
        void import('./utils/dataExporter').then((exp) => {
          const s = store.getState();
          const fc = exp.buildScenarioGeoJson(s);
          exp.downloadTextBlob(
            `${JSON.stringify(fc, null, 2)}\n`,
            'blindspot-layers.geojson',
            'application/geo+json;charset=utf-8',
          );
          toast.show(`Exported blindspot-layers.geojson (${fc.features.length} features)`, {
            tone: 'success',
            durationMs: 3000,
          });
        });
      },
      onShare: () => {
        void handleShareScenario();
      },
      onExportCard: () => {
        void handleExportCard();
      },
      onOpenLibrary: () => {
        void ensureLibraryModal().then((modal) => {
          const s = store.getState();
          modal.renderLists(userLibraryRecords, starterStudies);
          modal.open(s.customTitle ?? s.hotspot.name);
        });
      },
      onOpenInfo: () => {
        void ensureInfoModal().then((modal) => {
          modal.open();
        });
      },
      onDesktopSidebarChange: (expanded) => {
        profileChart.setDesktopSidebarExpanded(expanded);
      },
    },
    locationSearch.toggleButton,
  );

  const handleStrategicDrillDown = (
    targetId: string,
    hotspotId: HotspotId,
    mode: 'defend' | 'strike',
  ): void => {
    stopPlaybackLoop();
    terrainClient.cancelChannel('path');
    terrainClient.cancelChannel('salvo');
    terrainClient.cancelChannel('simulation');
    terrainClient.cancelChannel('rose');
    terrainClient.cancelChannel('optimizer');
    terrainClient.cancelChannel('sweep');
    clearLocationHash();
    lastWrittenHash = '';

    const next = enterStrategicDrillDownInState(store.getState(), targetId, hotspotId, mode);
    store.setState(next);
    applyViewMode();
    applyMapDisplayMode();
    shell.selectTab(mode === 'strike' ? 'attack' : 'radars');

    const target = resolveDefendedTarget(next.defendedTargetId);
    if (target) {
      mapController.flyToPoint(target.position, 7.2);
    } else {
      mapController.flyToHotspot(next.hotspot);
    }

    syncMapVectors();
    dispatchViewshed('full');
    dispatchPathAnalysis();

    if (target) {
      toast.show(
        mode === 'strike'
          ? `Strike Corridor Plotted → ${target.name} (${next.radars.length}-site full-spectrum IADS)`
          : `Defending ${target.name} (${next.radars.length}-site full-spectrum layered IADS)`,
        { tone: 'success', durationMs: 4200 },
      );
    }
  };

  strategicHud = new StrategicHud(strategicFilters, {
    onChangeFilters: (next) => {
      strategicFilters = next;
      strategicLayer.setFilters(next);
      strategicHud?.setFilters(next);
    },
    onFocusDefend: (targetId, hotspotId) => {
      handleStrategicDrillDown(targetId, hotspotId, 'defend');
    },
    onPlanStrike: (targetId, hotspotId) => {
      handleStrategicDrillDown(targetId, hotspotId, 'strike');
    },
    onDismissSiteCard: () => {
      strategicLayer.setSelectedSite(null);
      strategicHud?.setSelectedSite(null);
    },
  });

  appRoot.append(
    strategicHud.rootEl,
    locationSearch.popover,
    placementBanner.element,
    profileChart.togglePillEl,
    profileChart.drawerEl,
    toast.element,
  );

  let prevPlayingProgressOnly = -1;
  let prevOptimizerResult = store.getState().optimizerResult;
  const unsubscribeStore = store.subscribe((state) => {
    const isAnimFrameProgress =
      state.isPlaying &&
      animFrameId !== null &&
      state.playbackProgress !== prevPlayingProgressOnly;
    prevPlayingProgressOnly = state.playbackProgress;

    if (!isAnimFrameProgress) {
      shell.updateState(state);
      profileChart.update(
        state.pathAnalysis,
        toLeadProfileProgress(state, state.playbackProgress),
        state.profileOpen,
      );
    }

    if (state.optimizerResult !== prevOptimizerResult) {
      prevOptimizerResult = state.optimizerResult;
      targetLayer.syncCandidates(state.optimizerResult?.candidates ?? []);
    }

    placementBanner.update(
      state.interactionMode,
      state.radars,
      getActiveAxisWaypoints(state),
    );
    mapController.setCrosshairCursor(state.interactionMode.kind !== 'idle');
  });

  const unsubscribeMapClick = mapController.onMapClick((point) => {
    if (store.getState().viewMode === 'strategic_overview') {
      return;
    }
    if (store.getState().interactionMode.kind !== 'idle') {
      completePlacementAt(point);
    }
  });

  const unsubscribeView = mapController.onViewChange((view) => {
    shell.updateTelemetry(view);
  });

  const handleKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      if (isHelpPopoverOpen()) {
        closeHelpPopover();
        return;
      }
      if (libraryModal?.isOpen()) {
        libraryModal.close();
        return;
      }
      if (infoModal?.isOpen()) {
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
    applyViewMode();
    applyTerrain3DAttr();
    mapController.applyCameraSnapshot(decoded.scenario.camera);
    overlayLayer.setBrochureVisible(restored.showBrochure);
    syncMapVectors();
    scheduleViewshed('full');
  };
  window.addEventListener('hashchange', handleHashChange);

  // Initial visual payoff: Strategic Overview (zero DEM storm) on fresh load,
  // or immediate Tactical DEM raycasting on #s=... deep links.
  applyViewMode();
  applyMapDisplayMode();
  syncMapVectors();
  profileChart.update(store.getState().pathAnalysis, 0, false);
  if (store.getState().viewMode === 'tactical') {
    dispatchViewshed('full');
    dispatchPathAnalysis();
  }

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
      if (salvoTimer !== null) {
        clearTimeout(salvoTimer);
      }
      closeHelpPopover();
      window.removeEventListener('keydown', handleKeydown);
      window.removeEventListener('hashchange', handleHashChange);
      unsubscribeStore();
      unsubscribeMapClick();
      unsubscribeView();
      toast.destroy();
      infoModal?.destroy();
      strategicHud?.destroy();
      strategicLayer.destroy();
      profileChart.destroy();
      locationSearch.destroy();
      targetLayer.destroy();
      ewLayer.destroy();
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
