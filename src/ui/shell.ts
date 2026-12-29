import {
  MAX_ALTITUDE_M,
  MIN_ALTITUDE_M,
  RCS_PRESETS,
  THREAT_PRESETS,
} from '../data';
import type { CameraViewState } from '../map/mapController';
import { evaluateUndergroundMslHint } from '../physics';
import {
  getActiveDefenderFaction,
  type PlaybackSpeed,
  type RadarPatch,
  type ScenarioState,
} from '../state/store';
import type {
  AltitudeReference,
  AtmospherePreset,
  BearingVulnerability,
  DefendedTarget,
  DefenseTemplateId,
  EmconMode,
  HotspotId,
  HotspotPreset,
  MobileSheetSnap,
  MonteCarloConfig,
  OptimizedSiteCandidate,
  RadarPresetId,
  SalvoPlaybackConfig,
  SensitivitySweepAxis,
  StandoffJammer,
  TargetProfile,
  ThreatPresetId,
  UiTab,
  ViewshedQuality,
} from '../types';
import { AttackPanel } from './attackPanel';
import { closeHelpPopover, createHelpButton } from './helpPopover';
import { RadarPanel } from './radarPanel';
import { type OriginPlotChoice, SimPanel } from './simPanel';
import { TopBar } from './topBar';

const TAB_ITEMS: readonly {
  readonly id: UiTab;
  readonly label: string;
  readonly shortLabel: string;
}[] = [
  { id: 'radars', label: 'Radars', shortLabel: 'Radars' },
  { id: 'target', label: 'Target', shortLabel: 'Target' },
  { id: 'attack', label: 'Attack', shortLabel: 'Attack' },
  { id: 'simulate', label: 'Simulate', shortLabel: 'Sim' },
];

const QUICK_ALTITUDES: readonly number[] = [60, 150, 500, 3000, 10000];
const SNAP_ORDER: readonly MobileSheetSnap[] = ['collapsed', 'half', 'expanded'];
const ATMOSPHERE_OPTIONS: readonly {
  readonly id: AtmospherePreset;
  readonly label: string;
  readonly caption: string;
}[] = [
  {
    id: 'standard',
    label: 'Std 4/3',
    caption: 'Standard 4/3-Earth RF refraction (R_eff = 8,495 km), 1.0× nominal band range.',
  },
  {
    id: 'maritime_ducting',
    label: 'Duct k=2.0',
    caption: 'Maritime evaporation ducting (k = 2.0, R_eff = 12,742 km) extends low-altitude RF horizons.',
  },
  {
    id: 'monsoon_rain',
    label: 'Monsoon',
    caption: 'Heavy rain attenuates X (0.78×), C (0.90×), S (0.97×) range & X/C terminal Pk (0.93×); VHF unaffected.',
  },
];

function formatCoord(value: number, pos: string, neg: string): string {
  return `${Math.abs(value).toFixed(3)}°${value >= 0 ? pos : neg}`;
}

function altitudeToSliderPos(altitudeM: number): number {
  const clamped = Math.min(MAX_ALTITUDE_M, Math.max(MIN_ALTITUDE_M, altitudeM));
  const ratio = Math.log(clamped / MIN_ALTITUDE_M) / Math.log(MAX_ALTITUDE_M / MIN_ALTITUDE_M);
  return Math.round(ratio * 1000);
}

function sliderPosToAltitude(pos: number): number {
  const ratio = Math.min(1, Math.max(0, pos / 1000));
  const raw = MIN_ALTITUDE_M * (MAX_ALTITUDE_M / MIN_ALTITUDE_M) ** ratio;
  let step = 10;
  if (raw >= 5000) step = 250;
  else if (raw >= 1000) step = 100;
  else if (raw >= 300) step = 50;
  return Math.min(MAX_ALTITUDE_M, Math.max(MIN_ALTITUDE_M, Math.round(raw / step) * step));
}

function formatAltitudeShort(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(meters % 1000 === 0 ? 0 : 1)}km` : `${meters}m`;
}

export interface TacticalShellCallbacks {
  readonly onSelectHotspot: (hotspotId: HotspotId) => void;
  readonly onTargetChange: (target: TargetProfile, quality: ViewshedQuality) => void;
  readonly onToggleBrochure: () => void;
  readonly onToggle3D: () => void;
  readonly onToggleStrategicOverview: () => void;
  readonly onCycleMapDisplayMode: () => void;
  readonly onStartPlaceRadar: (presetId: RadarPresetId) => void;
  readonly onStartReposition: (radarId: string) => void;
  readonly onSelectRadar: (radarId: string) => void;
  readonly onCenterRadar: (radarId: string) => void;
  readonly onUpdateRadar: (
    radarId: string,
    patch: RadarPatch,
    quality: ViewshedQuality,
    skipPreviewRebuild?: boolean,
  ) => void;
  readonly onDeleteRadar: (radarId: string) => void;
  readonly onSwitchToAgl: () => void;
  readonly onToggleSandboxUnlock: () => void;
  readonly onSelectThreat: (threatId: ThreatPresetId) => void;
  readonly onTogglePlay: () => void;
  readonly onRestartPlayback: () => void;
  readonly onSetPlaybackSpeed: (speed: PlaybackSpeed) => void;
  readonly onScrubPlayback: (progress01: number) => void;
  readonly onStartPlotRoute: () => void;
  readonly onResetRoute: () => void;
  readonly onClearRoute: () => void;
  readonly onToggleProfile: () => void;
  readonly onSelectAxis: (axisId: string) => void;
  readonly onAddAxis: () => void;
  readonly onRemoveAxis: (axisId: string) => void;
  readonly onQuickPincer: (axisCount: 2 | 3) => void;
  readonly onUpdateSalvoConfig: (patch: Partial<SalvoPlaybackConfig>) => void;
  readonly onSelectDefendedTarget: (targetId: string | null) => void;
  readonly onPlotOriginChoice: (target: DefendedTarget, choice: OriginPlotChoice) => void;
  readonly onQuickDeployDefense: (target: DefendedTarget, templateId: DefenseTemplateId) => void;
  readonly onSelectDefenseTemplate: (templateId: DefenseTemplateId) => void;
  readonly onToggleNetworkedIaccs: () => void;
  readonly onSetAtmosphere: (atmosphere: AtmospherePreset) => void;
  readonly onUpdateStandoffJammer: (
    patch: Partial<StandoffJammer> & { readonly autoAimTarget?: boolean },
    quality: ViewshedQuality,
  ) => void;
  readonly onToggleSelfProtectionJamming: () => void;
  readonly onSetAllSamsEmcon: (mode: EmconMode) => void;
  readonly onSetRoseCorridorKm: (km: number) => void;
  readonly onRunVulnerabilityRose: () => void;
  readonly onSelectRoseBearing: (bearing: BearingVulnerability) => void;
  readonly onSetOptimizerPreset: (presetId: RadarPresetId) => void;
  readonly onRunSiteOptimizer: () => void;
  readonly onDeployOptimizedCandidate: (candidate: OptimizedSiteCandidate) => void;
  readonly onUpdateSimConfig: (patch: Partial<MonteCarloConfig>) => void;
  readonly onRandomizeSeed: () => void;
  readonly onRunSimulation: () => void;
  readonly onPinBaseline: () => void;
  readonly onClearBaseline: () => void;
  readonly onCompareBaselineSameSeed: () => void;
  readonly onUpdateSweepConfig: (patch: {
    readonly axis?: SensitivitySweepAxis;
    readonly trialsPerPoint?: number;
  }) => void;
  readonly onRunSensitivitySweep: () => void;
  readonly onExportCsv: () => void;
  readonly onExportJson: () => void;
  readonly onExportGeoJson: () => void;
  readonly onShare: () => void;
  readonly onExportCard: () => void;
  readonly onOpenLibrary: () => void;
  readonly onOpenInfo: () => void;
  readonly onDesktopSidebarChange?: (expanded: boolean) => void;
}

interface TargetControlRefs {
  readonly altValueEl: HTMLElement;
  readonly altSliderEl: HTMLInputElement;
  readonly aglBtn: HTMLButtonElement;
  readonly mslBtn: HTMLButtonElement;
  readonly quickAltBtns: Map<number, HTMLButtonElement>;
  readonly rcsMultEl: HTMLElement;
  readonly rcsBtns: Map<string, HTMLButtonElement>;
  readonly atmBtns: Map<AtmospherePreset, HTMLButtonElement>;
  readonly atmCaptionEl: HTMLElement;
  readonly sojToggleBtn: HTMLButtonElement;
  readonly sojControlsWrap: HTMLElement;
  readonly sojPowerValEl: HTMLElement;
  readonly sojPowerSliderEl: HTMLInputElement;
  readonly sojAzValEl: HTMLElement;
  readonly sojAzSliderEl: HTMLInputElement;
  readonly spjToggleBtn: HTMLButtonElement;
  readonly brochureToggleBtn: HTMLButtonElement;
  readonly iaccsToggleBtn: HTMLButtonElement;
  readonly mythHeadlineEl: HTMLElement;
  readonly mslHintWrapEl: HTMLElement;
  readonly mslHintTextEl: HTMLElement;
  readonly coverageStatEl: HTMLElement;
  readonly overlapStatEl: HTMLElement;
}

export class TacticalShell {
  private readonly topBar: TopBar;
  private readonly desktopDrawer: HTMLElement;
  private readonly desktopTabButtons = new Map<UiTab, HTMLButtonElement>();
  private readonly desktopContent: HTMLElement;
  private readonly mobileSheet: HTMLElement;
  private readonly sheetHandle: HTMLButtonElement;
  private readonly sheetStateLabel: HTMLElement;
  private readonly mobilePeekTitle: HTMLElement;
  private readonly mobilePeekMeta: HTMLElement;
  private readonly mobileTabButtons = new Map<UiTab, HTMLButtonElement>();
  private readonly mobileContent: HTMLElement;
  private readonly telemetryEl: HTMLElement;
  private readonly callbacks: TacticalShellCallbacks;
  private readonly desktopRadarPanel: RadarPanel;
  private readonly mobileRadarPanel: RadarPanel;
  private readonly desktopAttackPanel: AttackPanel;
  private readonly mobileAttackPanel: AttackPanel;
  private readonly desktopSimPanel: SimPanel;
  private readonly mobileSimPanel: SimPanel;

  private state: ScenarioState;
  private activeTab: UiTab = 'radars';
  private desktopExpanded = true;
  private mobileSnap: MobileSheetSnap = 'collapsed';
  private dragStartY = 0;
  private dragMoved = false;
  private isDragging = false;
  private lastSliderEmitMs = 0;

  private desktopTargetRefs: TargetControlRefs | null = null;
  private mobileTargetRefs: TargetControlRefs | null = null;

  constructor(
    root: HTMLElement,
    hotspots: readonly HotspotPreset[],
    initialState: ScenarioState,
    callbacks: TacticalShellCallbacks,
    searchToggleBtn?: HTMLButtonElement,
  ) {
    this.state = initialState;
    this.callbacks = callbacks;

    const radarCallbacks = {
      onStartPlaceRadar: callbacks.onStartPlaceRadar,
      onStartReposition: callbacks.onStartReposition,
      onSelectRadar: callbacks.onSelectRadar,
      onCenterRadar: callbacks.onCenterRadar,
      onUpdateRadar: callbacks.onUpdateRadar,
      onDeleteRadar: callbacks.onDeleteRadar,
      onSwitchToAgl: callbacks.onSwitchToAgl,
      onToggleSandboxUnlock: callbacks.onToggleSandboxUnlock,
    };

    const attackCallbacks = {
      onSelectThreat: callbacks.onSelectThreat,
      onTogglePlay: callbacks.onTogglePlay,
      onRestart: callbacks.onRestartPlayback,
      onSetSpeed: callbacks.onSetPlaybackSpeed,
      onScrub: callbacks.onScrubPlayback,
      onStartPlotRoute: callbacks.onStartPlotRoute,
      onResetRoute: callbacks.onResetRoute,
      onClearRoute: callbacks.onClearRoute,
      onToggleProfile: callbacks.onToggleProfile,
      onSelectAxis: callbacks.onSelectAxis,
      onAddAxis: callbacks.onAddAxis,
      onRemoveAxis: callbacks.onRemoveAxis,
      onQuickPincer: callbacks.onQuickPincer,
      onUpdateSalvoConfig: callbacks.onUpdateSalvoConfig,
    };

    const simCallbacks = {
      onSelectDefendedTarget: callbacks.onSelectDefendedTarget,
      onPlotOriginChoice: callbacks.onPlotOriginChoice,
      onQuickDeployDefense: callbacks.onQuickDeployDefense,
      onSelectDefenseTemplate: callbacks.onSelectDefenseTemplate,
      onToggleNetworkedIaccs: callbacks.onToggleNetworkedIaccs,
      onSetAllSamsEmcon: callbacks.onSetAllSamsEmcon,
      onSetRoseCorridorKm: callbacks.onSetRoseCorridorKm,
      onRunVulnerabilityRose: callbacks.onRunVulnerabilityRose,
      onSelectRoseBearing: callbacks.onSelectRoseBearing,
      onSetOptimizerPreset: callbacks.onSetOptimizerPreset,
      onRunSiteOptimizer: callbacks.onRunSiteOptimizer,
      onDeployOptimizedCandidate: callbacks.onDeployOptimizedCandidate,
      onUpdateSimConfig: callbacks.onUpdateSimConfig,
      onRandomizeSeed: callbacks.onRandomizeSeed,
      onRunSimulation: callbacks.onRunSimulation,
      onPinBaseline: callbacks.onPinBaseline,
      onClearBaseline: callbacks.onClearBaseline,
      onCompareBaselineSameSeed: callbacks.onCompareBaselineSameSeed,
      onUpdateSweepConfig: callbacks.onUpdateSweepConfig,
      onRunSensitivitySweep: callbacks.onRunSensitivitySweep,
      onExportCsv: callbacks.onExportCsv,
      onExportJson: callbacks.onExportJson,
      onExportGeoJson: callbacks.onExportGeoJson,
    };

    this.desktopRadarPanel = new RadarPanel('desktop', radarCallbacks);
    this.mobileRadarPanel = new RadarPanel('mobile', radarCallbacks);
    this.desktopAttackPanel = new AttackPanel('desktop', attackCallbacks);
    this.mobileAttackPanel = new AttackPanel('mobile', attackCallbacks);
    this.desktopSimPanel = new SimPanel('desktop', simCallbacks);
    this.mobileSimPanel = new SimPanel('mobile', simCallbacks);

    this.topBar = new TopBar(
      hotspots,
      initialState.hotspot.id,
      {
        onSelectHotspot: (id) => callbacks.onSelectHotspot(id),
        onToggleSidebar: () => this.toggleDesktopSidebar(),
        onToggleBrochure: () => callbacks.onToggleBrochure(),
        onToggle3D: () => callbacks.onToggle3D(),
        onToggleStrategicOverview: () => callbacks.onToggleStrategicOverview(),
        onCycleMapDisplayMode: () => callbacks.onCycleMapDisplayMode(),
        onShare: () => callbacks.onShare(),
        onExportCard: () => callbacks.onExportCard(),
        onOpenLibrary: () => callbacks.onOpenLibrary(),
        onOpenInfo: () => callbacks.onOpenInfo(),
      },
      searchToggleBtn,
    );
    root.append(this.topBar.element, this.topBar.controlsBar);

    this.desktopDrawer = document.createElement('aside');
    this.desktopDrawer.id = 'desktop-drawer';
    this.desktopDrawer.setAttribute('aria-label', 'Tactical controls');
    this.desktopDrawer.dataset['collapsed'] = 'false';
    this.desktopDrawer.className =
      'desktop-drawer tactical-surface hidden md:flex flex-col rounded-2xl shadow-2xl shadow-black/50 overflow-hidden';

    const desktopTabs = this.buildTabBar('desktop', this.desktopTabButtons);
    this.desktopContent = document.createElement('div');
    this.desktopContent.id = 'desktop-panel-content';
    this.desktopContent.className = 'tactical-scroll flex-1 overflow-y-auto p-4 space-y-4';
    this.desktopDrawer.append(desktopTabs, this.desktopContent);
    root.append(this.desktopDrawer);

    this.telemetryEl = document.createElement('div');
    this.telemetryEl.id = 'camera-telemetry';
    this.telemetryEl.className =
      'tactical-surface font-mono-tabular fixed left-3 bottom-3 z-20 hidden md:flex items-center gap-3 rounded-lg px-3 py-1.5 text-[11px] text-slate-300 shadow-lg shadow-black/40 pointer-events-none';
    this.telemetryEl.style.bottom = 'calc(var(--safe-bottom) + 12px)';
    this.telemetryEl.style.left = 'calc(var(--safe-left) + 12px)';
    root.append(this.telemetryEl);

    this.mobileSheet = document.createElement('section');
    this.mobileSheet.id = 'mobile-sheet';
    this.mobileSheet.setAttribute('aria-label', 'Scenario details');
    this.mobileSheet.dataset['snap'] = this.mobileSnap;
    this.mobileSheet.dataset['dragging'] = 'false';
    this.mobileSheet.className =
      'mobile-sheet tactical-surface md:hidden flex flex-col shadow-2xl shadow-black/60 overflow-hidden';

    this.sheetHandle = document.createElement('button');
    this.sheetHandle.id = 'sheet-handle';
    this.sheetHandle.type = 'button';
    this.sheetHandle.setAttribute('aria-label', 'Expand or collapse scenario panel');
    this.sheetHandle.className =
      'flex flex-col items-center justify-center w-full px-4 pt-2 pb-2 shrink-0 cursor-grab active:cursor-grabbing text-left select-none min-h-[72px] border-b panel-divider';

    const grip = document.createElement('span');
    grip.className = 'w-10 h-1 rounded-full bg-slate-500/70 mb-2';

    const peekRow = document.createElement('div');
    peekRow.className = 'w-full flex items-center justify-between gap-2 min-w-0';

    const peekLeft = document.createElement('div');
    peekLeft.className = 'min-w-0 flex-1';

    this.mobilePeekTitle = document.createElement('div');
    this.mobilePeekTitle.id = 'mobile-peek-title';
    this.mobilePeekTitle.className = 'text-sm font-semibold text-slate-100 truncate leading-tight';

    this.mobilePeekMeta = document.createElement('div');
    this.mobilePeekMeta.id = 'mobile-peek-meta';
    this.mobilePeekMeta.className =
      'font-mono-tabular text-[11px] text-slate-400 truncate mt-0.5';

    peekLeft.append(this.mobilePeekTitle, this.mobilePeekMeta);

    this.sheetStateLabel = document.createElement('span');
    this.sheetStateLabel.id = 'sheet-state-label';
    this.sheetStateLabel.className =
      'text-[10px] font-medium uppercase tracking-wider text-emerald-300 bg-emerald-500/12 border border-emerald-500/30 rounded-md px-2 py-1 shrink-0';
    this.sheetStateLabel.textContent = 'Expand';

    peekRow.append(peekLeft, this.sheetStateLabel);
    this.sheetHandle.append(grip, peekRow);

    this.bindSheetGestures();

    const mobileTabs = this.buildTabBar('mobile', this.mobileTabButtons);
    this.mobileContent = document.createElement('div');
    this.mobileContent.id = 'mobile-panel-content';
    this.mobileContent.className = 'tactical-scroll flex-1 overflow-y-auto px-3.5 py-2.5 space-y-2.5';

    this.mobileSheet.append(this.sheetHandle, mobileTabs, this.mobileContent);
    root.append(this.mobileSheet);

    window.addEventListener('resize', () => {
      this.topBar.setSidebarExpanded(this.desktopExpanded);
    });

    this.topBar.setSidebarExpanded(this.desktopExpanded);
    this.syncTopBar();
    this.renderPanelContent();
    this.updateTelemetry({
      lat: initialState.hotspot.camera.center[1],
      lng: initialState.hotspot.camera.center[0],
      zoom: initialState.hotspot.camera.zoom,
    });
  }

  private buildTabBar(
    scope: 'desktop' | 'mobile',
    registry: Map<UiTab, HTMLButtonElement>,
  ): HTMLElement {
    const bar = document.createElement('nav');
    bar.setAttribute('role', 'tablist');
    bar.setAttribute('aria-label', `${scope} panel tabs`);
    bar.className = 'grid grid-cols-4 border-b panel-divider shrink-0 bg-black/20';

    for (const item of TAB_ITEMS) {
      const btn = document.createElement('button');
      btn.id = `${scope}-tab-${item.id}`;
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      if (item.label !== item.shortLabel) {
        const full = document.createElement('span');
        full.className = 'hidden sm:inline';
        full.textContent = item.label;
        const compact = document.createElement('span');
        compact.className = 'sm:hidden';
        compact.textContent = item.shortLabel;
        btn.append(full, compact);
      } else {
        btn.textContent = item.label;
      }
      btn.className = 'min-h-[44px] text-xs font-medium tracking-wide transition-colors cursor-pointer';
      btn.addEventListener('click', () => {
        this.setActiveTab(item.id);
      });
      registry.set(item.id, btn);
      bar.append(btn);
    }

    this.syncTabStyles(registry);
    return bar;
  }

  private syncTabStyles(registry: Map<UiTab, HTMLButtonElement>): void {
    for (const [id, btn] of registry.entries()) {
      const active = id === this.activeTab;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.className = active
        ? 'min-h-[44px] text-xs font-semibold tracking-wide transition-colors cursor-pointer text-emerald-300 border-b-2 border-emerald-400 bg-emerald-500/5'
        : 'min-h-[44px] text-xs font-medium tracking-wide transition-colors cursor-pointer text-slate-400 hover:text-slate-200 border-b-2 border-transparent';
    }
  }

  private setMobileSnap(snap: MobileSheetSnap): void {
    this.mobileSnap = snap;
    this.mobileSheet.dataset['snap'] = snap;
    this.sheetStateLabel.textContent =
      snap === 'collapsed' ? 'Expand' : snap === 'half' ? 'Full' : 'Hide';
  }

  collapseMobileSheet(): void {
    this.setMobileSnap('collapsed');
  }

  focusRadarEditor(): void {
    if (this.activeTab !== 'radars') {
      this.setActiveTab('radars');
    }
    if (!this.desktopExpanded && window.matchMedia('(min-width: 768px)').matches) {
      this.toggleDesktopSidebar();
    }
  }

  selectTab(tab: UiTab): void {
    if (this.activeTab !== tab) {
      this.setActiveTab(tab);
    }
    if (!this.desktopExpanded && window.matchMedia('(min-width: 768px)').matches) {
      this.toggleDesktopSidebar();
    }
  }

  private bindSheetGestures(): void {
    this.sheetHandle.addEventListener('pointerdown', (event: PointerEvent) => {
      this.isDragging = true;
      this.dragMoved = false;
      this.dragStartY = event.clientY;
      this.mobileSheet.dataset['dragging'] = 'true';
      this.sheetHandle.setPointerCapture(event.pointerId);
    });

    this.sheetHandle.addEventListener('pointermove', (event: PointerEvent) => {
      if (!this.isDragging) return;
      if (Math.abs(event.clientY - this.dragStartY) > 10) {
        this.dragMoved = true;
      }
    });

    const finishDrag = (event: PointerEvent): void => {
      if (!this.isDragging) return;
      this.isDragging = false;
      this.mobileSheet.dataset['dragging'] = 'false';
      if (this.sheetHandle.hasPointerCapture(event.pointerId)) {
        this.sheetHandle.releasePointerCapture(event.pointerId);
      }

      const deltaY = event.clientY - this.dragStartY;
      if (!this.dragMoved) {
        const idx = SNAP_ORDER.indexOf(this.mobileSnap);
        const nextSnap = SNAP_ORDER[(idx + 1) % SNAP_ORDER.length] ?? 'collapsed';
        this.setMobileSnap(nextSnap);
        return;
      }

      if (deltaY < -45) {
        this.setMobileSnap(this.mobileSnap === 'collapsed' ? 'half' : 'expanded');
      } else if (deltaY > 45) {
        this.setMobileSnap(this.mobileSnap === 'expanded' ? 'half' : 'collapsed');
      }
    };

    this.sheetHandle.addEventListener('pointerup', finishDrag);
    this.sheetHandle.addEventListener('pointercancel', finishDrag);
    this.setMobileSnap(this.mobileSnap);
  }

  private syncTopBar(): void {
    this.topBar.setActiveHotspot(this.state.hotspot.id);
    this.topBar.setStrategicActive(this.state.viewMode === 'strategic_overview');
    this.topBar.setBrochureActive(this.state.showBrochure);
    this.topBar.setTerrain3DActive(this.state.terrain3d);
    this.topBar.setMapDisplayMode(this.state.mapDisplayMode);
    this.topBar.setViewshedStatus(this.state.statusText, this.state.statusTone);
    this.topBar.setAtmosphere(this.state.atmosphere);
  }

  setExportingCard(busy: boolean): void {
    this.topBar.setExportingCard(busy);
  }

  private updatePeekMeta(): void {
    const activeCount = this.state.radars.filter((r) => r.enabled).length;
    const pctPart = this.state.stats
      ? ` · ${this.state.stats.coverageVsBrochurePct.toFixed(1)}%`
      : '';
    this.mobilePeekTitle.textContent = this.state.customTitle ?? this.state.hotspot.name;
    this.mobilePeekMeta.textContent =
      `${activeCount} sites · ${this.state.target.altitudeMeters.toLocaleString()}m ${this.state.target.altitudeReference.toUpperCase()}${pctPart}`;
  }

  patchPlaybackProgress(state: ScenarioState): void {
    this.state = state;
    if (this.activeTab === 'attack') {
      this.desktopAttackPanel.patchProgressOnly(state);
      this.mobileAttackPanel.patchProgressOnly(state);
    }
  }

  updateState(next: ScenarioState, options?: { readonly forceRebuild?: boolean }): void {
    const hotspotChanged = this.state.hotspot.id !== next.hotspot.id;
    const titleChanged = this.state.customTitle !== next.customTitle;
    this.state = next;
    this.syncTopBar();
    this.updatePeekMeta();

    const force = (options?.forceRebuild ?? false) || hotspotChanged || titleChanged;

    if (this.activeTab === 'radars') {
      const panelState = {
        radars: next.radars,
        target: next.target,
        selectedRadarId: next.selectedRadarId,
        interactionMode: next.interactionMode,
        stats: next.stats,
        atmosphere: next.atmosphere,
        threat: THREAT_PRESETS[next.threatId],
        defenderFaction: getActiveDefenderFaction(next),
        sandboxUnlockFactions: next.sandboxUnlockFactions,
      };
      this.desktopRadarPanel.renderOrPatch(
        this.desktopContent,
        this.buildDesktopTheaterHeader(),
        panelState,
        force,
      );
      this.mobileRadarPanel.renderOrPatch(
        this.mobileContent,
        null,
        panelState,
        force,
      );
      return;
    }

    if (this.activeTab === 'attack') {
      this.desktopAttackPanel.renderOrPatch(
        this.desktopContent,
        this.buildDesktopTheaterHeader(),
        next,
        force,
      );
      this.mobileAttackPanel.renderOrPatch(
        this.mobileContent,
        null,
        next,
        force,
      );
      return;
    }

    if (this.activeTab === 'simulate') {
      this.desktopSimPanel.render(this.desktopContent, this.buildDesktopTheaterHeader(), next);
      this.mobileSimPanel.render(this.mobileContent, null, next);
      return;
    }

    if (
      this.activeTab === 'target' &&
      !force &&
      this.desktopTargetRefs !== null &&
      this.mobileTargetRefs !== null
    ) {
      this.patchTargetRefs(this.desktopTargetRefs);
      this.patchTargetRefs(this.mobileTargetRefs);
      return;
    }

    this.renderPanelContent();
  }

  setActiveTab(tab: UiTab): void {
    closeHelpPopover();
    this.activeTab = tab;
    this.syncTabStyles(this.desktopTabButtons);
    this.syncTabStyles(this.mobileTabButtons);
    this.renderPanelContent();
  }

  toggleDesktopSidebar(): void {
    closeHelpPopover();
    this.desktopExpanded = !this.desktopExpanded;
    this.desktopDrawer.dataset['collapsed'] = this.desktopExpanded ? 'false' : 'true';
    this.topBar.setSidebarExpanded(this.desktopExpanded);
    this.callbacks.onDesktopSidebarChange?.(this.desktopExpanded);
  }

  updateTelemetry(view: CameraViewState): void {
    this.telemetryEl.textContent =
      `${formatCoord(view.lat, 'N', 'S')}  ${formatCoord(view.lng, 'E', 'W')}  Z${view.zoom.toFixed(1)}`;
  }

  private renderPanelContent(): void {
    this.updatePeekMeta();
    this.desktopTargetRefs = null;
    this.mobileTargetRefs = null;
    this.desktopAttackPanel.resetMount();
    this.mobileAttackPanel.resetMount();

    if (this.activeTab === 'radars') {
      const panelState = {
        radars: this.state.radars,
        target: this.state.target,
        selectedRadarId: this.state.selectedRadarId,
        interactionMode: this.state.interactionMode,
        stats: this.state.stats,
        atmosphere: this.state.atmosphere,
        threat: THREAT_PRESETS[this.state.threatId],
        defenderFaction: getActiveDefenderFaction(this.state),
        sandboxUnlockFactions: this.state.sandboxUnlockFactions,
      };
      this.desktopRadarPanel.renderOrPatch(
        this.desktopContent,
        this.buildDesktopTheaterHeader(),
        panelState,
        true,
      );
      // Mobile omits duplicate theater title since #sheet-handle already displays it.
      this.mobileRadarPanel.renderOrPatch(this.mobileContent, null, panelState, true);
      return;
    }

    if (this.activeTab === 'target') {
      const desktopBuilt = this.buildTargetPanel('desktop', true);
      const mobileBuilt = this.buildTargetPanel('mobile', false);
      this.desktopTargetRefs = desktopBuilt.refs;
      this.mobileTargetRefs = mobileBuilt.refs;
      this.desktopContent.replaceChildren(desktopBuilt.fragment);
      this.mobileContent.replaceChildren(mobileBuilt.fragment);
      this.patchTargetRefs(this.desktopTargetRefs);
      this.patchTargetRefs(this.mobileTargetRefs);
      return;
    }

    if (this.activeTab === 'simulate') {
      this.desktopSimPanel.render(
        this.desktopContent,
        this.buildDesktopTheaterHeader(),
        this.state,
      );
      this.mobileSimPanel.render(this.mobileContent, null, this.state);
      return;
    }

    this.desktopAttackPanel.renderOrPatch(
      this.desktopContent,
      this.buildDesktopTheaterHeader(),
      this.state,
      true,
    );
    this.mobileAttackPanel.renderOrPatch(this.mobileContent, null, this.state, true);
  }

  private buildDesktopTheaterHeader(): HTMLElement {
    const { hotspot } = this.state;
    const theater = document.createElement('section');
    theater.className = 'space-y-1.5 pb-3 border-b panel-divider';

    const tag = document.createElement('div');
    tag.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-cyan-400';
    tag.textContent = hotspot.regionTag;

    const name = document.createElement('h2');
    name.className = 'text-base font-semibold text-slate-100 leading-snug';
    name.textContent = this.state.customTitle ?? hotspot.name;

    const desc = document.createElement('p');
    desc.className = 'text-xs leading-relaxed text-slate-400';
    desc.textContent = hotspot.description;

    theater.append(tag, name, desc);
    return theater;
  }

  private buildTargetPanel(
    scope: 'desktop' | 'mobile',
    includeHeader: boolean,
  ): {
    readonly fragment: DocumentFragment;
    readonly refs: TargetControlRefs;
  } {
    const frag = document.createDocumentFragment();
    if (includeHeader) {
      frag.append(this.buildDesktopTheaterHeader());
    }

    const section = document.createElement('section');
    section.className = 'space-y-3.5';

    const mythCard = document.createElement('div');
    mythCard.className = 'rounded-xl bg-slate-900/75 border border-slate-700/50 px-3 py-2 flex items-center justify-between gap-2';
    const mythLabel = document.createElement('span');
    mythLabel.className = 'text-[10px] font-semibold uppercase tracking-wider text-slate-400';
    mythLabel.textContent = 'Reality vs. Brochure';
    const mythHeadlineEl = document.createElement('span');
    mythHeadlineEl.id = `${scope}-target-myth-metric`;
    mythHeadlineEl.className = 'font-mono-tabular text-xs font-semibold text-emerald-300';
    mythCard.append(mythLabel, mythHeadlineEl);

    const mslHintWrapEl = document.createElement('div');
    mslHintWrapEl.id = `${scope}-target-msl-hint`;
    mslHintWrapEl.hidden = true;
    mslHintWrapEl.className = 'rounded-xl bg-amber-500/12 border border-amber-500/45 p-3 space-y-2';
    const mslHintTextEl = document.createElement('p');
    mslHintTextEl.className = 'text-[11px] leading-relaxed text-amber-200';
    const switchAglBtn = document.createElement('button');
    switchAglBtn.id = `${scope}-target-switch-agl-btn`;
    switchAglBtn.type = 'button';
    switchAglBtn.textContent = 'Switch to AGL';
    switchAglBtn.className =
      'w-full min-h-[40px] rounded-lg text-xs font-semibold bg-amber-500/20 text-amber-100 border border-amber-400/50 hover:bg-amber-500/30 cursor-pointer';
    switchAglBtn.addEventListener('click', () => {
      this.callbacks.onSwitchToAgl();
    });
    mslHintWrapEl.append(mslHintTextEl, switchAglBtn);

    const altHeader = document.createElement('div');
    altHeader.className = 'flex items-center justify-between gap-2';
    const altTitleGroup = document.createElement('span');
    altTitleGroup.className = 'inline-flex items-center gap-1';
    const altLabel = document.createElement('label');
    altLabel.htmlFor = `${scope}-alt-slider`;
    altLabel.className = 'text-[11px] font-semibold uppercase tracking-wider text-slate-300';
    altLabel.textContent = 'Target Altitude';
    altTitleGroup.append(altLabel, createHelpButton('target_altitude', scope));
    const altValueEl = document.createElement('span');
    altValueEl.id = `${scope}-alt-value`;
    altValueEl.className = 'font-mono-tabular text-sm font-semibold text-emerald-300';
    altHeader.append(altTitleGroup, altValueEl);

    const altSliderEl = document.createElement('input');
    altSliderEl.id = `${scope}-alt-slider`;
    altSliderEl.type = 'range';
    altSliderEl.min = '0';
    altSliderEl.max = '1000';
    altSliderEl.step = '1';
    altSliderEl.className = 'tactical-slider';

    let altThrottleTimer: ReturnType<typeof setTimeout> | null = null;
    altSliderEl.addEventListener('input', () => {
      const nextAlt = sliderPosToAltitude(Number(altSliderEl.value));
      altValueEl.textContent = `${nextAlt.toLocaleString()} m ${this.state.target.altitudeReference.toUpperCase()}`;
      const now = performance.now();
      const elapsed = now - this.lastSliderEmitMs;
      if (elapsed >= 80) {
        if (altThrottleTimer !== null) {
          clearTimeout(altThrottleTimer);
          altThrottleTimer = null;
        }
        this.lastSliderEmitMs = now;
        this.callbacks.onTargetChange(
          { ...this.state.target, altitudeMeters: nextAlt },
          'preview',
        );
        return;
      }
      if (altThrottleTimer !== null) {
        clearTimeout(altThrottleTimer);
      }
      altThrottleTimer = setTimeout(() => {
        altThrottleTimer = null;
        this.lastSliderEmitMs = performance.now();
        this.callbacks.onTargetChange(
          { ...this.state.target, altitudeMeters: nextAlt },
          'preview',
        );
      }, Math.max(10, 80 - elapsed));
    });

    altSliderEl.addEventListener('change', () => {
      if (altThrottleTimer !== null) {
        clearTimeout(altThrottleTimer);
        altThrottleTimer = null;
      }
      const nextAlt = sliderPosToAltitude(Number(altSliderEl.value));
      this.callbacks.onTargetChange(
        { ...this.state.target, altitudeMeters: nextAlt },
        'full',
      );
    });

    const quickRow = document.createElement('div');
    quickRow.className = 'grid grid-cols-5 gap-1.5';
    const quickAltBtns = new Map<number, HTMLButtonElement>();
    for (const meters of QUICK_ALTITUDES) {
      const btn = document.createElement('button');
      btn.id = `${scope}-alt-quick-${meters}`;
      btn.type = 'button';
      btn.textContent = formatAltitudeShort(meters);
      btn.addEventListener('click', () => {
        this.callbacks.onTargetChange(
          { ...this.state.target, altitudeMeters: meters },
          'full',
        );
      });
      quickAltBtns.set(meters, btn);
      quickRow.append(btn);
    }

    const altBlock = document.createElement('div');
    altBlock.className = 'space-y-1.5';
    altBlock.append(altHeader, altSliderEl, quickRow);

    const refBlock = document.createElement('div');
    refBlock.className = 'space-y-1.5';
    const refLabel = document.createElement('div');
    refLabel.className = 'text-[11px] font-semibold uppercase tracking-wider text-slate-300';
    refLabel.textContent = 'Altitude Reference';
    const refRow = document.createElement('div');
    refRow.className = 'grid grid-cols-2 gap-1.5 bg-black/30 p-1 rounded-xl border border-slate-700/40';

    const makeRefBtn = (ref: AltitudeReference, label: string): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.id = `${scope}-ref-${ref}`;
      btn.type = 'button';
      btn.textContent = label;
      btn.addEventListener('click', () => {
        this.callbacks.onTargetChange(
          { ...this.state.target, altitudeReference: ref },
          'full',
        );
      });
      return btn;
    };

    const aglBtn = makeRefBtn('agl', 'AGL (Ground)');
    const mslBtn = makeRefBtn('msl', 'MSL (Sea Level)');
    refRow.append(aglBtn, mslBtn);
    refBlock.append(refLabel, refRow);

    const rcsBlock = document.createElement('div');
    rcsBlock.className = 'space-y-2';
    const rcsHeader = document.createElement('div');
    rcsHeader.className = 'flex items-center justify-between gap-2';
    const rcsTitleGroup = document.createElement('span');
    rcsTitleGroup.className = 'inline-flex items-center gap-1';
    const rcsLabel = document.createElement('span');
    rcsLabel.className = 'text-[11px] font-semibold uppercase tracking-wider text-slate-300';
    rcsLabel.textContent = 'Target RCS';
    rcsTitleGroup.append(rcsLabel, createHelpButton('target_rcs', scope));
    const rcsMultEl = document.createElement('span');
    rcsMultEl.className = 'font-mono-tabular text-[11px] text-cyan-300';
    rcsHeader.append(rcsTitleGroup, rcsMultEl);

    const rcsGrid = document.createElement('div');
    rcsGrid.className = 'space-y-1.5';
    const rcsBtns = new Map<string, HTMLButtonElement>();
    for (const preset of RCS_PRESETS) {
      const btn = document.createElement('button');
      btn.id = `${scope}-rcs-${preset.id}`;
      btn.type = 'button';
      btn.addEventListener('click', () => {
        this.callbacks.onTargetChange(
          {
            ...this.state.target,
            rcsM2: preset.rcsM2,
            rcsPresetId: preset.id,
          },
          'full',
        );
      });
      const left = document.createElement('span');
      left.className = 'text-xs font-medium';
      left.textContent = preset.name;
      const right = document.createElement('span');
      right.className = 'font-mono-tabular text-[11px]';
      right.textContent = `${preset.shortName} · ×${(preset.rcsM2 ** 0.25).toFixed(2)}`;
      btn.append(left, right);
      rcsBtns.set(preset.id, btn);
      rcsGrid.append(btn);
    }
    rcsBlock.append(rcsHeader, rcsGrid);

    const atmBlock = document.createElement('div');
    atmBlock.className = 'space-y-1.5';
    const atmLabelRow = document.createElement('div');
    atmLabelRow.className = 'flex items-center gap-1';
    const atmLabel = document.createElement('div');
    atmLabel.className = 'text-[11px] font-semibold uppercase tracking-wider text-slate-300';
    atmLabel.textContent = 'Atmosphere & Propagation';
    atmLabelRow.append(atmLabel, createHelpButton('atmosphere', scope));
    const atmRow = document.createElement('div');
    atmRow.className = 'grid grid-cols-3 gap-1 bg-black/30 p-1 rounded-xl border border-slate-700/40';
    const atmBtns = new Map<AtmospherePreset, HTMLButtonElement>();
    for (const opt of ATMOSPHERE_OPTIONS) {
      const btn = document.createElement('button');
      btn.id = `${scope}-atm-${opt.id}`;
      btn.type = 'button';
      btn.textContent = opt.label;
      btn.addEventListener('click', () => {
        this.callbacks.onSetAtmosphere(opt.id);
      });
      atmBtns.set(opt.id, btn);
      atmRow.append(btn);
    }
    const atmCaptionEl = document.createElement('p');
    atmCaptionEl.id = `${scope}-atm-caption`;
    atmCaptionEl.className = 'text-[10px] leading-snug text-slate-400';
    atmBlock.append(atmLabelRow, atmRow, atmCaptionEl);

    // Electronic Warfare (SOJ Standoff Jammer + Self-Protection Jamming) card
    const ewCard = document.createElement('div');
    ewCard.className = 'rounded-xl bg-slate-900/75 border border-fuchsia-500/30 p-3 space-y-2';

    const ewHeader = document.createElement('div');
    ewHeader.className = 'flex items-center justify-between gap-2';
    const ewTitle = document.createElement('div');
    ewTitle.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-fuchsia-300';
    ewTitle.textContent = 'Electronic Warfare (EW)';
    ewHeader.append(ewTitle, createHelpButton('soj_jammer', scope));

    const sojToggleBtn = document.createElement('button');
    sojToggleBtn.id = `${scope}-soj-toggle`;
    sojToggleBtn.type = 'button';
    sojToggleBtn.addEventListener('click', () => {
      this.callbacks.onUpdateStandoffJammer(
        { enabled: !this.state.standoffJammer.enabled },
        'full',
      );
    });

    const sojControlsWrap = document.createElement('div');
    sojControlsWrap.id = `${scope}-soj-controls`;
    sojControlsWrap.className = 'space-y-2 pt-1';

    const sojPowerHead = document.createElement('div');
    sojPowerHead.className = 'flex items-baseline justify-between';
    const sojPowerLbl = document.createElement('label');
    sojPowerLbl.htmlFor = `${scope}-soj-power-slider`;
    sojPowerLbl.className = 'text-[10px] font-semibold uppercase tracking-wider text-slate-400';
    sojPowerLbl.textContent = 'Jammer Power';
    const sojPowerValEl = document.createElement('span');
    sojPowerValEl.id = `${scope}-soj-power-val`;
    sojPowerValEl.className = 'font-mono-tabular text-xs font-semibold text-fuchsia-300';
    sojPowerHead.append(sojPowerLbl, sojPowerValEl);

    const sojPowerSliderEl = document.createElement('input');
    sojPowerSliderEl.id = `${scope}-soj-power-slider`;
    sojPowerSliderEl.type = 'range';
    sojPowerSliderEl.min = '25';
    sojPowerSliderEl.max = '250';
    sojPowerSliderEl.step = '5';
    sojPowerSliderEl.className = 'tactical-slider';
    sojPowerSliderEl.addEventListener('input', () => {
      const kw = Number(sojPowerSliderEl.value);
      sojPowerValEl.textContent = `${kw} kW`;
      this.callbacks.onUpdateStandoffJammer({ jamPowerKw: kw }, 'preview');
    });
    sojPowerSliderEl.addEventListener('change', () => {
      this.callbacks.onUpdateStandoffJammer(
        { jamPowerKw: Number(sojPowerSliderEl.value) },
        'full',
      );
    });

    const sojAzHead = document.createElement('div');
    sojAzHead.className = 'flex items-baseline justify-between';
    const sojAzLbl = document.createElement('label');
    sojAzLbl.htmlFor = `${scope}-soj-az-slider`;
    sojAzLbl.className = 'text-[10px] font-semibold uppercase tracking-wider text-slate-400';
    sojAzLbl.textContent = 'Strobe Azimuth (35°)';
    const sojAzValEl = document.createElement('span');
    sojAzValEl.id = `${scope}-soj-az-val`;
    sojAzValEl.className = 'font-mono-tabular text-xs font-semibold text-fuchsia-300';
    sojAzHead.append(sojAzLbl, sojAzValEl);

    const sojAzSliderEl = document.createElement('input');
    sojAzSliderEl.id = `${scope}-soj-az-slider`;
    sojAzSliderEl.type = 'range';
    sojAzSliderEl.min = '0';
    sojAzSliderEl.max = '359';
    sojAzSliderEl.step = '1';
    sojAzSliderEl.className = 'tactical-slider';
    sojAzSliderEl.addEventListener('input', () => {
      const az = Number(sojAzSliderEl.value);
      sojAzValEl.textContent = `${az}°`;
      this.callbacks.onUpdateStandoffJammer({ azimuthDeg: az }, 'preview');
    });
    sojAzSliderEl.addEventListener('change', () => {
      this.callbacks.onUpdateStandoffJammer(
        { azimuthDeg: Number(sojAzSliderEl.value) },
        'full',
      );
    });

    const sojAimBtn = document.createElement('button');
    sojAimBtn.id = `${scope}-soj-aim-btn`;
    sojAimBtn.type = 'button';
    sojAimBtn.textContent = 'Auto-Aim Active Target';
    sojAimBtn.className =
      'w-full min-h-[38px] rounded-lg text-[11px] font-semibold bg-fuchsia-500/16 text-fuchsia-200 border border-fuchsia-500/40 hover:bg-fuchsia-500/26 cursor-pointer transition-colors';
    sojAimBtn.addEventListener('click', () => {
      this.callbacks.onUpdateStandoffJammer({ autoAimTarget: true }, 'full');
    });

    sojControlsWrap.append(sojPowerHead, sojPowerSliderEl, sojAzHead, sojAzSliderEl, sojAimBtn);

    const spjRow = document.createElement('div');
    spjRow.className = 'flex items-center gap-1.5';
    const spjToggleBtn = document.createElement('button');
    spjToggleBtn.id = `${scope}-spj-toggle`;
    spjToggleBtn.type = 'button';
    spjToggleBtn.addEventListener('click', () => {
      this.callbacks.onToggleSelfProtectionJamming();
    });
    spjRow.append(spjToggleBtn, createHelpButton('spj_jammer', scope));

    ewCard.append(ewHeader, sojToggleBtn, sojControlsWrap, spjRow);

    const brochureToggleBtn = document.createElement('button');
    brochureToggleBtn.id = `${scope}-brochure-toggle`;
    brochureToggleBtn.type = 'button';
    brochureToggleBtn.addEventListener('click', () => {
      this.callbacks.onToggleBrochure();
    });

    const iaccsToggleBtn = document.createElement('button');
    iaccsToggleBtn.id = `${scope}-target-iaccs-toggle`;
    iaccsToggleBtn.type = 'button';
    iaccsToggleBtn.addEventListener('click', () => {
      this.callbacks.onToggleNetworkedIaccs();
    });

    const statsGrid = document.createElement('div');
    statsGrid.className = 'grid grid-cols-2 gap-2';
    const covBox = this.createStatBox('COVERAGE AREA', '—', 'TERRAIN MASKED');
    const ovBox = this.createStatBox('OVERLAP AREA', '—', '2+ RADARS');
    const coverageStatEl = covBox.querySelector('.stat-val') as HTMLElement;
    const overlapStatEl = ovBox.querySelector('.stat-val') as HTMLElement;
    statsGrid.append(covBox, ovBox);

    section.append(
      mythCard,
      mslHintWrapEl,
      altBlock,
      refBlock,
      rcsBlock,
      atmBlock,
      ewCard,
      brochureToggleBtn,
      iaccsToggleBtn,
      statsGrid,
    );
    frag.append(section);

    return {
      fragment: frag,
      refs: {
        altValueEl,
        altSliderEl,
        aglBtn,
        mslBtn,
        quickAltBtns,
        rcsMultEl,
        rcsBtns,
        atmBtns,
        atmCaptionEl,
        sojToggleBtn,
        sojControlsWrap,
        sojPowerValEl,
        sojPowerSliderEl,
        sojAzValEl,
        sojAzSliderEl,
        spjToggleBtn,
        brochureToggleBtn,
        iaccsToggleBtn,
        mythHeadlineEl,
        mslHintWrapEl,
        mslHintTextEl,
        coverageStatEl,
        overlapStatEl,
      },
    };
  }

  private patchTargetRefs(refs: TargetControlRefs): void {
    const {
      radars,
      target,
      showBrochure,
      networkedIaccs,
      atmosphere,
      standoffJammer,
      selfProtectionJamming,
      stats,
    } = this.state;

    refs.mythHeadlineEl.textContent = stats
      ? `${stats.coverageAreaKm2.toLocaleString()} km² · ${stats.coverageVsBrochurePct.toFixed(1)}%`
      : '—';

    const hint = evaluateUndergroundMslHint(target, radars, stats);
    refs.mslHintWrapEl.hidden = !hint.triggered;
    if (hint.triggered) {
      const elevSuffix =
        hint.minSiteGroundElevM !== null
          ? ` (sites ≥ ${hint.minSiteGroundElevM.toLocaleString()} m)`
          : '';
      refs.mslHintTextEl.textContent = `Target MSL (${hint.targetAltitudeMsl.toLocaleString()} m) is below local terrain elevation${elevSuffix} — switch to AGL for terrain-following flight.`;
    }

    refs.altValueEl.textContent = `${target.altitudeMeters.toLocaleString()} m ${target.altitudeReference.toUpperCase()}`;
    const desiredPos = String(altitudeToSliderPos(target.altitudeMeters));
    if (refs.altSliderEl.value !== desiredPos) {
      refs.altSliderEl.value = desiredPos;
    }

    for (const [meters, btn] of refs.quickAltBtns.entries()) {
      const active = target.altitudeMeters === meters;
      btn.className = active
        ? 'min-h-[36px] rounded-lg font-mono-tabular text-[11px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/45 cursor-pointer'
        : 'min-h-[36px] rounded-lg font-mono-tabular text-[11px] text-slate-300 bg-slate-900/65 border border-slate-700/40 hover:border-slate-500/60 cursor-pointer';
    }

    refs.aglBtn.setAttribute('aria-pressed', target.altitudeReference === 'agl' ? 'true' : 'false');
    refs.aglBtn.className =
      target.altitudeReference === 'agl'
        ? 'min-h-[44px] rounded-lg text-xs font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/45 cursor-pointer'
        : 'min-h-[44px] rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 border border-transparent cursor-pointer';

    refs.mslBtn.setAttribute('aria-pressed', target.altitudeReference === 'msl' ? 'true' : 'false');
    refs.mslBtn.className =
      target.altitudeReference === 'msl'
        ? 'min-h-[44px] rounded-lg text-xs font-semibold bg-cyan-500/20 text-cyan-300 border border-cyan-500/45 cursor-pointer'
        : 'min-h-[44px] rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 border border-transparent cursor-pointer';

    refs.rcsMultEl.textContent = `${target.rcsM2} m² (×${(target.rcsM2 ** 0.25).toFixed(2)})`;
    for (const [id, btn] of refs.rcsBtns.entries()) {
      const active = target.rcsPresetId === id;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.className = active
        ? 'w-full min-h-[44px] flex items-center justify-between px-3 rounded-xl bg-emerald-500/16 text-emerald-200 border border-emerald-500/45 cursor-pointer transition-colors'
        : 'w-full min-h-[44px] flex items-center justify-between px-3 rounded-xl bg-slate-900/65 text-slate-300 border border-slate-700/40 hover:border-slate-500/60 cursor-pointer transition-colors';
    }

    for (const opt of ATMOSPHERE_OPTIONS) {
      const btn = refs.atmBtns.get(opt.id);
      if (!btn) continue;
      const active = atmosphere === opt.id;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      if (active) {
        refs.atmCaptionEl.textContent = opt.caption;
      }
      btn.className = active
        ? opt.id === 'maritime_ducting'
          ? 'min-h-[44px] px-1.5 rounded-lg text-[11px] font-semibold bg-cyan-500/20 text-cyan-200 border border-cyan-400/50 cursor-pointer truncate'
          : opt.id === 'monsoon_rain'
            ? 'min-h-[44px] px-1.5 rounded-lg text-[11px] font-semibold bg-amber-500/20 text-amber-200 border border-amber-400/50 cursor-pointer truncate'
            : 'min-h-[44px] px-1.5 rounded-lg text-[11px] font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-500/45 cursor-pointer truncate'
        : 'min-h-[44px] px-1.5 rounded-lg text-[11px] font-medium text-slate-400 hover:text-slate-200 border border-transparent cursor-pointer truncate';
    }

    refs.sojToggleBtn.setAttribute('aria-pressed', standoffJammer.enabled ? 'true' : 'false');
    refs.sojToggleBtn.textContent = standoffJammer.enabled
      ? `Standoff Jammer (SOJ): ON (${standoffJammer.jamPowerKw} kW)`
      : 'Standoff Jammer (SOJ): OFF';
    refs.sojToggleBtn.className = standoffJammer.enabled
      ? 'w-full min-h-[44px] rounded-xl text-xs font-semibold tracking-wide bg-fuchsia-500/22 text-fuchsia-100 border border-fuchsia-400/55 cursor-pointer transition-colors'
      : 'w-full min-h-[44px] rounded-xl text-xs font-medium tracking-wide bg-slate-900/65 text-slate-300 border border-slate-700/45 hover:border-fuchsia-400/40 cursor-pointer transition-colors';
    refs.sojControlsWrap.hidden = !standoffJammer.enabled;
    refs.sojPowerValEl.textContent = `${standoffJammer.jamPowerKw} kW`;
    if (refs.sojPowerSliderEl.value !== String(standoffJammer.jamPowerKw)) {
      refs.sojPowerSliderEl.value = String(standoffJammer.jamPowerKw);
    }
    refs.sojAzValEl.textContent = `${standoffJammer.azimuthDeg}°`;
    if (refs.sojAzSliderEl.value !== String(standoffJammer.azimuthDeg)) {
      refs.sojAzSliderEl.value = String(standoffJammer.azimuthDeg);
    }

    refs.spjToggleBtn.setAttribute('aria-pressed', selfProtectionJamming ? 'true' : 'false');
    refs.spjToggleBtn.textContent = selfProtectionJamming
      ? 'Self-Protection Jamming (SPJ): ON (Manned Jets)'
      : 'Self-Protection Jamming (SPJ): OFF';
    refs.spjToggleBtn.className = selfProtectionJamming
      ? 'flex-1 min-w-0 min-h-[42px] px-2 rounded-xl text-xs font-semibold tracking-wide bg-purple-500/20 text-purple-100 border border-purple-400/50 cursor-pointer transition-colors truncate'
      : 'flex-1 min-w-0 min-h-[42px] px-2 rounded-xl text-xs font-medium tracking-wide bg-slate-900/65 text-slate-300 border border-slate-700/45 hover:border-purple-400/40 cursor-pointer transition-colors truncate';

    refs.brochureToggleBtn.setAttribute('aria-pressed', showBrochure ? 'true' : 'false');
    refs.brochureToggleBtn.textContent = showBrochure
      ? 'Brochure Range Rings: ON'
      : 'Brochure Range Rings: OFF';
    refs.brochureToggleBtn.className = showBrochure
      ? 'w-full min-h-[44px] rounded-xl text-xs font-semibold tracking-wide bg-red-500/14 text-red-300 border border-red-500/45 cursor-pointer transition-colors'
      : 'w-full min-h-[44px] rounded-xl text-xs font-medium tracking-wide bg-slate-900/65 text-slate-300 border border-slate-700/40 hover:border-slate-500/60 cursor-pointer transition-colors';

    refs.iaccsToggleBtn.setAttribute('aria-pressed', networkedIaccs ? 'true' : 'false');
    refs.iaccsToggleBtn.textContent = networkedIaccs
      ? 'Networked IACCS (Engage-on-Remote): ON'
      : 'Networked IACCS (Engage-on-Remote): OFF';
    refs.iaccsToggleBtn.className = networkedIaccs
      ? 'w-full min-h-[44px] rounded-xl text-xs font-semibold tracking-wide bg-cyan-500/18 text-cyan-200 border border-cyan-400/50 cursor-pointer transition-colors'
      : 'w-full min-h-[44px] rounded-xl text-xs font-medium tracking-wide bg-slate-900/65 text-slate-300 border border-slate-700/40 hover:border-slate-500/60 cursor-pointer transition-colors';

    refs.coverageStatEl.textContent = stats
      ? `${stats.coverageAreaKm2.toLocaleString()} km²`
      : '—';
    refs.overlapStatEl.textContent = stats
      ? `${stats.overlapAreaKm2.toLocaleString()} km²`
      : '—';
  }

  private createStatBox(label: string, value: string, sublabel: string): HTMLElement {
    const box = document.createElement('div');
    box.className = 'rounded-xl bg-slate-900/65 border border-slate-700/40 p-3';

    const labelEl = document.createElement('div');
    labelEl.className = 'text-[10px] font-medium tracking-wider text-slate-400';
    labelEl.textContent = label;

    const valueEl = document.createElement('div');
    valueEl.className = 'stat-val font-mono-tabular text-sm font-semibold text-slate-100 mt-1';
    valueEl.textContent = value;

    const subEl = document.createElement('div');
    subEl.className = 'font-mono-tabular text-[10px] text-emerald-400 mt-0.5';
    subEl.textContent = sublabel;

    box.append(labelEl, valueEl, subEl);
    return box;
  }
}
