import { RADAR_PRESETS, THREAT_PRESETS } from '../data';
import type { CameraViewState } from '../map/mapController';
import type { HotspotId, HotspotPreset, MobileSheetSnap, UiTab } from '../types';
import { TopBar } from './topBar';

const TAB_ITEMS: readonly { readonly id: UiTab; readonly label: string }[] = [
  { id: 'radars', label: 'Radars' },
  { id: 'target', label: 'Target' },
  { id: 'attack', label: 'Attack' },
];

const SNAP_ORDER: readonly MobileSheetSnap[] = ['collapsed', 'half', 'expanded'];

function formatCoord(value: number, pos: string, neg: string): string {
  return `${Math.abs(value).toFixed(3)}°${value >= 0 ? pos : neg}`;
}

export interface TacticalShellCallbacks {
  readonly onSelectHotspot: (hotspotId: HotspotId) => void;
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

  private activeHotspot: HotspotPreset;
  private activeTab: UiTab = 'radars';
  private desktopExpanded = true;
  private mobileSnap: MobileSheetSnap = 'collapsed';
  private dragStartY = 0;
  private dragMoved = false;
  private isDragging = false;

  constructor(
    root: HTMLElement,
    hotspots: readonly HotspotPreset[],
    initialHotspot: HotspotPreset,
    callbacks: TacticalShellCallbacks,
  ) {
    this.activeHotspot = initialHotspot;

    // 1. Floating top bar
    this.topBar = new TopBar(hotspots, initialHotspot.id, {
      onSelectHotspot: (id) => callbacks.onSelectHotspot(id),
      onToggleSidebar: () => this.toggleDesktopSidebar(),
    });
    root.append(this.topBar.element);

    // 2. Desktop collapsible left drawer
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

    // 3. Desktop camera telemetry readout (bottom-left)
    this.telemetryEl = document.createElement('div');
    this.telemetryEl.id = 'camera-telemetry';
    this.telemetryEl.className =
      'tactical-surface font-mono-tabular fixed left-3 bottom-3 z-20 hidden md:flex items-center gap-3 rounded-lg px-3 py-1.5 text-[11px] text-slate-300 shadow-lg shadow-black/40 pointer-events-none';
    this.telemetryEl.style.bottom = 'calc(var(--safe-bottom) + 12px)';
    this.telemetryEl.style.left = 'calc(var(--safe-left) + 12px)';
    root.append(this.telemetryEl);

    // 4. Mobile 3-state collapsible bottom sheet
    this.mobileSheet = document.createElement('section');
    this.mobileSheet.id = 'mobile-sheet';
    this.mobileSheet.setAttribute('aria-label', 'Scenario details');
    this.mobileSheet.dataset['snap'] = this.mobileSnap;
    this.mobileSheet.dataset['dragging'] = 'false';
    this.mobileSheet.className =
      'mobile-sheet tactical-surface md:hidden flex flex-col shadow-2xl shadow-black/60 overflow-hidden';

    // Sheet drag/tap handle bar (peek state = 78px total height)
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

    this.renderPanelContent();
    this.updateTelemetry({
      lat: initialHotspot.camera.center[1],
      lng: initialHotspot.camera.center[0],
      zoom: initialHotspot.camera.zoom,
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
      const deltaY = event.clientY - this.dragStartY;
      if (Math.abs(deltaY) > 10) {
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

  setActiveHotspot(hotspot: HotspotPreset): void {
    this.activeHotspot = hotspot;
    this.topBar.setActiveHotspot(hotspot.id);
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
    const hotspot = this.activeHotspot;
    const threat = THREAT_PRESETS[hotspot.defaultThreatId];

    this.mobilePeekTitle.textContent = hotspot.name;
    this.mobilePeekMeta.textContent =
      `${hotspot.radars.length} sites · ${hotspot.defaultTarget.altitudeMeters}m ${hotspot.defaultTarget.altitudeReference.toUpperCase()} · ${hotspot.defaultTarget.rcsM2} m²`;

    const buildBody = (): DocumentFragment => {
      const frag = document.createDocumentFragment();

      // Theater summary header (common to all tabs)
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
      frag.append(theater);

      if (this.activeTab === 'radars') {
        const section = document.createElement('section');
        section.className = 'space-y-2.5';

        const heading = document.createElement('div');
        heading.className = 'flex items-center justify-between';
        const title = document.createElement('span');
        title.className = 'text-[11px] font-semibold uppercase tracking-wider text-slate-300';
        title.textContent = 'Deployed Sites';
        const count = document.createElement('span');
        count.className = 'font-mono-tabular text-[11px] text-emerald-400';
        count.textContent = `${hotspot.radars.length} ACTIVE`;
        heading.append(title, count);

        const list = document.createElement('div');
        list.className = 'space-y-2';

        for (const radar of hotspot.radars) {
          const preset = RADAR_PRESETS[radar.presetId];
          const card = document.createElement('div');
          card.className = 'rounded-xl bg-slate-900/65 border border-slate-700/40 p-3 space-y-2';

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
          rangeBadge.textContent = `${radar.refRangeKm} km`;
          top.append(nameBlock, rangeBadge);

          const meta = document.createElement('div');
          meta.className = 'flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-tabular text-slate-400';

          const coords = document.createElement('span');
          coords.textContent = `${formatCoord(radar.position.lat, 'N', 'S')} ${formatCoord(radar.position.lng, 'E', 'W')}`;
          meta.append(coords);

          const mountText = radar.mastExtended40V6M
            ? '40V6M 40m AGL'
            : `${radar.mountHeightMeters}m ${radar.mountReference.toUpperCase()}`;
          const mount = document.createElement('span');
          mount.className = radar.mastExtended40V6M ? 'text-amber-300' : 'text-slate-300';
          mount.textContent = mountText;
          meta.append(mount);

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
          'Terrain-masked viewshed overlay and draggable site controls activate in Milestones 3–4.';

        section.append(heading, list, note);
        frag.append(section);
      } else if (this.activeTab === 'target') {
        const section = document.createElement('section');
        section.className = 'space-y-3';

        const grid = document.createElement('div');
        grid.className = 'grid grid-cols-2 gap-2.5';

        const altBox = this.createStatBox(
          'TARGET ALTITUDE',
          `${hotspot.defaultTarget.altitudeMeters.toLocaleString()} m`,
          hotspot.defaultTarget.altitudeReference.toUpperCase(),
        );
        const rcsBox = this.createStatBox(
          'TARGET RCS',
          `${hotspot.defaultTarget.rcsM2} m²`,
          hotspot.defaultTarget.rcsPresetId.replace(/_/g, ' ').toUpperCase(),
        );
        grid.append(altBox, rcsBox);

        const note = document.createElement('p');
        note.className = 'text-[11px] text-slate-400 leading-relaxed';
        note.textContent =
          'Interactive altitude slider (30 m – 15,000 m, AGL/MSL toggle) and fourth-root RCS range scaling connect to the terrain raycaster in Milestones 2–4.';

        section.append(grid, note);
        frag.append(section);
      } else {
        const section = document.createElement('section');
        section.className = 'space-y-3';

        const grid = document.createElement('div');
        grid.className = 'grid grid-cols-2 gap-2.5';
        grid.append(
          this.createStatBox('THREAT PROFILE', threat.shortName, `${threat.speedKmh} km/h`),
          this.createStatBox(
            'SAMPLE ROUTE',
            `${hotspot.sampleWaypoints.length} WPT`,
            'READY',
          ),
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
      }

      return frag;
    };

    this.desktopContent.replaceChildren(buildBody());
    this.mobileContent.replaceChildren(buildBody());
  }

  private createStatBox(label: string, value: string, sublabel: string): HTMLElement {
    const box = document.createElement('div');
    box.className = 'rounded-xl bg-slate-900/65 border border-slate-700/40 p-3';

    const labelEl = document.createElement('div');
    labelEl.className = 'text-[10px] font-medium tracking-wider text-slate-400';
    labelEl.textContent = label;

    const valueEl = document.createElement('div');
    valueEl.className = 'font-mono-tabular text-sm font-semibold text-slate-100 mt-1';
    valueEl.textContent = value;

    const subEl = document.createElement('div');
    subEl.className = 'font-mono-tabular text-[10px] text-emerald-400 mt-0.5';
    subEl.textContent = sublabel;

    box.append(labelEl, valueEl, subEl);
    return box;
  }
}
