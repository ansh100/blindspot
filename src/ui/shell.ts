import {
  MAX_ALTITUDE_M,
  MIN_ALTITUDE_M,
  RADAR_PRESETS,
  RCS_PRESETS,
  THREAT_PRESETS,
} from '../data';
import type { CameraViewState } from '../map/mapController';
import { effectiveRangeKmForRcs } from '../physics';
import type {
  AltitudeReference,
  HotspotId,
  HotspotPreset,
  MobileSheetSnap,
  RadarSite,
  TargetProfile,
  UiTab,
  ViewshedQuality,
  ViewshedStats,
} from '../types';
import { TopBar } from './topBar';

const TAB_ITEMS: readonly { readonly id: UiTab; readonly label: string }[] = [
  { id: 'radars', label: 'Radars' },
  { id: 'target', label: 'Target' },
  { id: 'attack', label: 'Attack' },
];

const QUICK_ALTITUDES: readonly number[] = [60, 150, 500, 3000, 10000];
const SNAP_ORDER: readonly MobileSheetSnap[] = ['collapsed', 'half', 'expanded'];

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

export interface TacticalShellState {
  readonly hotspot: HotspotPreset;
  readonly radars: readonly RadarSite[];
  readonly target: TargetProfile;
  readonly showBrochure: boolean;
  readonly terrain3d: boolean;
  readonly selectedRadarId: string | null;
  readonly stats: ViewshedStats | null;
  readonly statusText: string;
  readonly statusTone: 'neutral' | 'computing' | 'warning';
}

export interface TacticalShellCallbacks {
  readonly onSelectHotspot: (hotspotId: HotspotId) => void;
  readonly onTargetChange: (target: TargetProfile, quality: ViewshedQuality) => void;
  readonly onToggleBrochure: () => void;
  readonly onToggle3D: () => void;
  readonly onSelectRadar: (radarId: string) => void;
}

interface TargetControlRefs {
  readonly altValueEl: HTMLElement;
  readonly altSliderEl: HTMLInputElement;
  readonly aglBtn: HTMLButtonElement;
  readonly mslBtn: HTMLButtonElement;
  readonly quickAltBtns: Map<number, HTMLButtonElement>;
  readonly rcsMultEl: HTMLElement;
  readonly rcsBtns: Map<string, HTMLButtonElement>;
  readonly brochureToggleBtn: HTMLButtonElement;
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
  private readonly mobilePeekTitle: HTMLElement;
  private readonly mobilePeekMeta: HTMLElement;
  private readonly mobileTabButtons = new Map<UiTab, HTMLButtonElement>();
  private readonly mobileContent: HTMLElement;
  private readonly telemetryEl: HTMLElement;
  private readonly callbacks: TacticalShellCallbacks;

  private state: TacticalShellState;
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
    initialState: TacticalShellState,
    callbacks: TacticalShellCallbacks,
  ) {
    this.state = initialState;
    this.callbacks = callbacks;

    this.topBar = new TopBar(hotspots, initialState.hotspot.id, {
      onSelectHotspot: (id) => callbacks.onSelectHotspot(id),
      onToggleSidebar: () => this.toggleDesktopSidebar(),
      onToggleBrochure: () => callbacks.onToggleBrochure(),
      onToggle3D: () => callbacks.onToggle3D(),
    });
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
      'flex flex-col items-center justify-center w-full px-4 pt-2 pb-2.5 shrink-0 cursor-grab active:cursor-grabbing text-left select-none min-h-[78px] border-b panel-divider';

    const grip = document.createElement('span');
    grip.className = 'w-10 h-1 rounded-full bg-slate-500/70 mb-2.5';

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

    const peekAction = document.createElement('span');
    peekAction.id = 'sheet-state-label';
    peekAction.className =
      'text-[10px] font-medium uppercase tracking-wider text-emerald-300 bg-emerald-500/12 border border-emerald-500/30 rounded-md px-2 py-1 shrink-0';
    peekAction.textContent = 'Expand';

    peekRow.append(peekLeft, peekAction);
    this.sheetHandle.append(grip, peekRow);

    this.bindSheetGestures(peekAction);

    const mobileTabs = this.buildTabBar('mobile', this.mobileTabButtons);
    this.mobileContent = document.createElement('div');
    this.mobileContent.id = 'mobile-panel-content';
    this.mobileContent.className = 'tactical-scroll flex-1 overflow-y-auto px-4 py-3 space-y-4';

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
    bar.className = 'grid grid-cols-3 border-b panel-divider shrink-0 bg-black/20';

    for (const item of TAB_ITEMS) {
      const btn = document.createElement('button');
      btn.id = `${scope}-tab-${item.id}`;
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.textContent = item.label;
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

  private bindSheetGestures(stateLabelEl: HTMLElement): void {
    const updateLabel = (): void => {
      stateLabelEl.textContent =
        this.mobileSnap === 'collapsed'
          ? 'Expand'
          : this.mobileSnap === 'half'
            ? 'Full'
            : 'Hide';
    };

    const applySnap = (snap: MobileSheetSnap): void => {
      this.mobileSnap = snap;
      this.mobileSheet.dataset['snap'] = snap;
      updateLabel();
    };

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
        applySnap(nextSnap);
        return;
      }

      if (deltaY < -45) {
        applySnap(this.mobileSnap === 'collapsed' ? 'half' : 'expanded');
      } else if (deltaY > 45) {
        applySnap(this.mobileSnap === 'expanded' ? 'half' : 'collapsed');
      }
    };

    this.sheetHandle.addEventListener('pointerup', finishDrag);
    this.sheetHandle.addEventListener('pointercancel', finishDrag);
    updateLabel();
  }

  private syncTopBar(): void {
    this.topBar.setActiveHotspot(this.state.hotspot.id);
    this.topBar.setBrochureActive(this.state.showBrochure);
    this.topBar.setTerrain3DActive(this.state.terrain3d);
    this.topBar.setViewshedStatus(this.state.statusText, this.state.statusTone);
  }

  private updatePeekMeta(): void {
    const activeCount = this.state.radars.filter((r) => r.enabled).length;
    this.mobilePeekTitle.textContent = this.state.hotspot.name;
    this.mobilePeekMeta.textContent =
      `${activeCount} sites · ${this.state.target.altitudeMeters.toLocaleString()}m ${this.state.target.altitudeReference.toUpperCase()} · ${this.state.target.rcsM2} m²`;
  }

  updateState(next: TacticalShellState, options?: { readonly skipRebuild?: boolean }): void {
    const prevHotspotId = this.state.hotspot.id;
    this.state = next;
    this.syncTopBar();
    this.updatePeekMeta();

    const canPatchTarget =
      this.activeTab === 'target' &&
      prevHotspotId === next.hotspot.id &&
      this.desktopTargetRefs !== null &&
      this.mobileTargetRefs !== null;

    if (options?.skipRebuild && canPatchTarget) {
      this.patchTargetRefs(this.desktopTargetRefs!);
      this.patchTargetRefs(this.mobileTargetRefs!);
      return;
    }

    if (canPatchTarget) {
      this.patchTargetRefs(this.desktopTargetRefs!);
      this.patchTargetRefs(this.mobileTargetRefs!);
      return;
    }

    this.renderPanelContent();
  }

  setActiveTab(tab: UiTab): void {
    this.activeTab = tab;
    this.syncTabStyles(this.desktopTabButtons);
    this.syncTabStyles(this.mobileTabButtons);
    this.renderPanelContent();
  }

  toggleDesktopSidebar(): void {
    this.desktopExpanded = !this.desktopExpanded;
    this.desktopDrawer.dataset['collapsed'] = this.desktopExpanded ? 'false' : 'true';
    this.topBar.setSidebarExpanded(this.desktopExpanded);
  }

  updateTelemetry(view: CameraViewState): void {
    this.telemetryEl.textContent =
      `${formatCoord(view.lat, 'N', 'S')}  ${formatCoord(view.lng, 'E', 'W')}  Z${view.zoom.toFixed(1)}`;
  }

  private renderPanelContent(): void {
    this.updatePeekMeta();
    this.desktopTargetRefs = null;
    this.mobileTargetRefs = null;

    if (this.activeTab === 'target') {
      const desktopBuilt = this.buildTargetPanel('desktop');
      const mobileBuilt = this.buildTargetPanel('mobile');
      this.desktopTargetRefs = desktopBuilt.refs;
      this.mobileTargetRefs = mobileBuilt.refs;
      this.desktopContent.replaceChildren(desktopBuilt.fragment);
      this.mobileContent.replaceChildren(mobileBuilt.fragment);
      this.patchTargetRefs(this.desktopTargetRefs);
      this.patchTargetRefs(this.mobileTargetRefs);
      return;
    }

    this.desktopContent.replaceChildren(this.buildStaticTabContent());
    this.mobileContent.replaceChildren(this.buildStaticTabContent());
  }

  private buildTheaterHeader(): HTMLElement {
    const { hotspot } = this.state;
    const theater = document.createElement('section');
    theater.className = 'space-y-1.5 pb-3 border-b panel-divider';

    const tag = document.createElement('div');
    tag.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-cyan-400';
    tag.textContent = hotspot.regionTag;

    const name = document.createElement('h2');
    name.className = 'text-base font-semibold text-slate-100 leading-snug';
    name.textContent = hotspot.name;

    const desc = document.createElement('p');
    desc.className = 'text-xs leading-relaxed text-slate-400';
    desc.textContent = hotspot.description;

    theater.append(tag, name, desc);
    return theater;
  }

  private buildLegendStrip(): HTMLElement {
    const strip = document.createElement('div');
    strip.className =
      'flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-slate-900/55 border border-slate-700/40 px-3 py-2 text-[10px] text-slate-300';

    const items: readonly { readonly label: string; readonly color: string; readonly dashed?: boolean }[] = [
      { label: '1 Radar', color: '#10b981' },
      { label: '2 Overlap', color: '#22d3ee' },
      { label: '3+ Overlap', color: '#f59e0b' },
      { label: 'Brochure', color: '#ef4444', dashed: true },
    ];

    for (const item of items) {
      const chip = document.createElement('span');
      chip.className = 'inline-flex items-center gap-1.5';
      const swatch = document.createElement('span');
      if (item.dashed) {
        swatch.className = 'w-3 h-0 border-t-2 border-dashed';
        swatch.style.borderColor = item.color;
      } else {
        swatch.className = 'w-2.5 h-2.5 rounded-sm';
        swatch.style.backgroundColor = item.color;
      }
      const text = document.createElement('span');
      text.textContent = item.label;
      chip.append(swatch, text);
      strip.append(chip);
    }

    return strip;
  }

  private buildStaticTabContent(): DocumentFragment {
    const frag = document.createDocumentFragment();
    frag.append(this.buildTheaterHeader());

    const { radars, target, stats, selectedRadarId, hotspot } = this.state;

    if (this.activeTab === 'radars') {
      const section = document.createElement('section');
      section.className = 'space-y-2.5';

      section.append(this.buildLegendStrip());

      if (stats) {
        const areaGrid = document.createElement('div');
        areaGrid.className = 'grid grid-cols-2 gap-2';
        areaGrid.append(
          this.createStatBox(
            'TERRAIN COVERAGE',
            `${stats.coverageAreaKm2.toLocaleString()} km²`,
            `DEM z${stats.demZoom} · ${stats.computeTimeMs}ms`,
          ),
          this.createStatBox(
            'MULTI-RADAR OVERLAP',
            `${stats.overlapAreaKm2.toLocaleString()} km²`,
            stats.tileErrors > 0 ? `${stats.tileErrors} TILE ERR` : `${stats.tilesCached + stats.tilesFetched} TILES`,
          ),
        );
        section.append(areaGrid);
      }

      const heading = document.createElement('div');
      heading.className = 'flex items-center justify-between pt-1';
      const title = document.createElement('span');
      title.className = 'text-[11px] font-semibold uppercase tracking-wider text-slate-300';
      title.textContent = 'Deployed Sites';
      const count = document.createElement('span');
      count.className = 'font-mono-tabular text-[11px] text-emerald-400';
      count.textContent = `${radars.filter((r) => r.enabled).length} ACTIVE`;
      heading.append(title, count);

      const list = document.createElement('div');
      list.className = 'space-y-2';

      for (const radar of radars) {
        const preset = RADAR_PRESETS[radar.presetId];
        const effRangeKm = Math.round(
          effectiveRangeKmForRcs(radar.refRangeKm, target.rcsM2, radar.maxInstrumentalRangeKm),
        );
        const isSelected = radar.id === selectedRadarId;
        const groundElev = stats?.siteGroundElevationsM[radar.id];

        const card = document.createElement('button');
        card.type = 'button';
        card.className = isSelected
          ? 'w-full text-left rounded-xl bg-slate-900/80 border border-cyan-500/60 p-3 space-y-2 transition-colors cursor-pointer'
          : 'w-full text-left rounded-xl bg-slate-900/65 border border-slate-700/40 hover:border-slate-500/60 p-3 space-y-2 transition-colors cursor-pointer';
        card.addEventListener('click', () => {
          this.callbacks.onSelectRadar(radar.id);
        });

        const top = document.createElement('div');
        top.className = 'flex items-start justify-between gap-2';

        const nameBlock = document.createElement('div');
        nameBlock.className = 'min-w-0';
        const siteLabel = document.createElement('div');
        siteLabel.className = 'text-xs font-semibold text-slate-100 truncate';
        siteLabel.textContent = radar.label;
        const presetName = document.createElement('div');
        presetName.className = 'text-[11px] text-slate-400 truncate';
        presetName.textContent = preset.name;
        nameBlock.append(siteLabel, presetName);

        const rangeBadge = document.createElement('span');
        rangeBadge.className =
          'font-mono-tabular text-[11px] font-medium text-emerald-300 bg-emerald-500/12 px-2 py-0.5 rounded-md shrink-0';
        rangeBadge.textContent = `${effRangeKm} km eff`;
        top.append(nameBlock, rangeBadge);

        const meta = document.createElement('div');
        meta.className =
          'flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-tabular text-slate-400';

        const coords = document.createElement('span');
        coords.textContent = `${formatCoord(radar.position.lat, 'N', 'S')} ${formatCoord(radar.position.lng, 'E', 'W')}`;
        meta.append(coords);

        const elevEl = document.createElement('span');
        elevEl.className = radar.mountReference === 'msl' ? 'text-amber-300' : 'text-emerald-300';
        elevEl.textContent =
          radar.mountReference === 'msl'
            ? `${radar.mountHeightMeters.toLocaleString()}m MSL`
            : groundElev !== undefined
              ? `${groundElev.toLocaleString()}m DEM`
              : 'DEM …';
        meta.append(elevEl);

        if (radar.mastExtended40V6M) {
          const mast = document.createElement('span');
          mast.className = 'text-amber-300';
          mast.textContent = '40V6M 40m';
          meta.append(mast);
        }

        if (radar.sectorEnabled && radar.sectorWidthDeg < 360) {
          const sector = document.createElement('span');
          sector.className = 'text-cyan-300';
          sector.textContent = `${radar.sectorWidthDeg}° @ ${radar.sectorAzimuthDeg}°`;
          meta.append(sector);
        }

        card.append(top, meta);
        list.append(card);
      }

      const note = document.createElement('p');
      note.className = 'text-[11px] text-slate-500 leading-relaxed pt-1';
      note.textContent =
        'Drag any marker on the map to recompute terrain shadows in real time. Full radar CRUD, 40V6M mast & sector controls arrive in Milestone 4.';

      section.append(heading, list, note);
      frag.append(section);
      return frag;
    }

    // Attack tab (Milestone 5 preview)
    const threat = THREAT_PRESETS[hotspot.defaultThreatId];
    const section = document.createElement('section');
    section.className = 'space-y-3';

    const grid = document.createElement('div');
    grid.className = 'grid grid-cols-2 gap-2.5';
    grid.append(
      this.createStatBox('THREAT PROFILE', threat.shortName, `${threat.speedKmh} km/h`),
      this.createStatBox('SAMPLE ROUTE', `${hotspot.sampleWaypoints.length} WPT`, 'READY'),
    );

    const descEl = document.createElement('p');
    descEl.className = 'text-xs text-slate-300 leading-relaxed';
    descEl.textContent = threat.description;

    const note = document.createElement('p');
    note.className = 'text-[11px] text-slate-500 leading-relaxed';
    note.textContent =
      'Waypoint plotting, animated threat playback, intercept verdict, and 2D LOS cross-section arrive in Milestone 5.';

    section.append(grid, descEl, note);
    frag.append(section);
    return frag;
  }

  private buildTargetPanel(scope: 'desktop' | 'mobile'): {
    readonly fragment: DocumentFragment;
    readonly refs: TargetControlRefs;
  } {
    const frag = document.createDocumentFragment();
    frag.append(this.buildTheaterHeader());

    const section = document.createElement('section');
    section.className = 'space-y-4';

    // Altitude slider header
    const altHeader = document.createElement('div');
    altHeader.className = 'flex items-baseline justify-between';
    const altLabel = document.createElement('label');
    altLabel.htmlFor = `${scope}-alt-slider`;
    altLabel.className = 'text-[11px] font-semibold uppercase tracking-wider text-slate-300';
    altLabel.textContent = 'Target Altitude';
    const altValueEl = document.createElement('span');
    altValueEl.id = `${scope}-alt-value`;
    altValueEl.className = 'font-mono-tabular text-sm font-semibold text-emerald-300';
    altHeader.append(altLabel, altValueEl);

    // Slider (logarithmic mapping for precision below 500 m)
    const altSliderEl = document.createElement('input');
    altSliderEl.id = `${scope}-alt-slider`;
    altSliderEl.type = 'range';
    altSliderEl.min = '0';
    altSliderEl.max = '1000';
    altSliderEl.step = '1';
    altSliderEl.className = 'tactical-slider';

    altSliderEl.addEventListener('input', () => {
      const nextAlt = sliderPosToAltitude(Number(altSliderEl.value));
      const now = performance.now();
      const shouldEmit = now - this.lastSliderEmitMs >= 85;
      if (shouldEmit) {
        this.lastSliderEmitMs = now;
      }
      this.callbacks.onTargetChange(
        { ...this.state.target, altitudeMeters: nextAlt },
        shouldEmit ? 'preview' : 'preview',
      );
    });

    altSliderEl.addEventListener('change', () => {
      const nextAlt = sliderPosToAltitude(Number(altSliderEl.value));
      this.callbacks.onTargetChange(
        { ...this.state.target, altitudeMeters: nextAlt },
        'full',
      );
    });

    // Quick altitude presets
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

    // AGL / MSL segmented toggle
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

    // RCS Presets
    const rcsBlock = document.createElement('div');
    rcsBlock.className = 'space-y-2';
    const rcsHeader = document.createElement('div');
    rcsHeader.className = 'flex items-baseline justify-between';
    const rcsLabel = document.createElement('span');
    rcsLabel.className = 'text-[11px] font-semibold uppercase tracking-wider text-slate-300';
    rcsLabel.textContent = 'Target RCS';
    const rcsMultEl = document.createElement('span');
    rcsMultEl.className = 'font-mono-tabular text-[11px] text-cyan-300';
    rcsHeader.append(rcsLabel, rcsMultEl);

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

    // Brochure ring toggle synced with top controls bar
    const brochureToggleBtn = document.createElement('button');
    brochureToggleBtn.id = `${scope}-brochure-toggle`;
    brochureToggleBtn.type = 'button';
    brochureToggleBtn.addEventListener('click', () => {
      this.callbacks.onToggleBrochure();
    });

    // Live coverage stats
    const statsGrid = document.createElement('div');
    statsGrid.className = 'grid grid-cols-2 gap-2';
    const covBox = this.createStatBox('COVERAGE AREA', '—', 'TERRAIN MASKED');
    const ovBox = this.createStatBox('OVERLAP AREA', '—', '2+ RADARS');
    const coverageStatEl = covBox.querySelector('.stat-val') as HTMLElement;
    const overlapStatEl = ovBox.querySelector('.stat-val') as HTMLElement;
    statsGrid.append(covBox, ovBox);

    section.append(altBlock, refBlock, rcsBlock, brochureToggleBtn, statsGrid);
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
        brochureToggleBtn,
        coverageStatEl,
        overlapStatEl,
      },
    };
  }

  private patchTargetRefs(refs: TargetControlRefs): void {
    const { target, showBrochure, stats } = this.state;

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

    refs.brochureToggleBtn.setAttribute('aria-pressed', showBrochure ? 'true' : 'false');
    refs.brochureToggleBtn.textContent = showBrochure
      ? 'Brochure Range Rings: ON'
      : 'Brochure Range Rings: OFF';
    refs.brochureToggleBtn.className = showBrochure
      ? 'w-full min-h-[44px] rounded-xl text-xs font-semibold tracking-wide bg-red-500/14 text-red-300 border border-red-500/45 cursor-pointer transition-colors'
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
