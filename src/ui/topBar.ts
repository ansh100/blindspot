import { isHotspotId, THEATER_REGION_LABELS, THEATER_REGION_ORDER } from '../data';
import { getAtmosphereParams } from '../physics';
import type { AtmospherePreset, HotspotId, HotspotPreset, MapDisplayMode } from '../types';
import { createHelpButton } from './helpPopover';

export interface TopBarCallbacks {
  readonly onSelectHotspot: (hotspotId: HotspotId) => void;
  readonly onToggleSidebar: () => void;
  readonly onToggleBrochure: () => void;
  readonly onToggle3D: () => void;
  readonly onToggleStrategicOverview: () => void;
  readonly onCycleMapDisplayMode: () => void;
  readonly onShare: () => void;
  readonly onExportCard: () => void;
  readonly onOpenLibrary: () => void;
  readonly onOpenInfo: () => void;
}

export class TopBar {
  readonly element: HTMLElement;
  readonly controlsBar: HTMLElement;
  private readonly selectEl: HTMLSelectElement;
  private readonly sidebarToggleBtn: HTMLButtonElement;
  private readonly brochureBtn: HTMLButtonElement;
  private readonly terrain3dBtn: HTMLButtonElement;
  private readonly strategicBtn: HTMLButtonElement;
  private readonly displayModeBtn: HTMLButtonElement;
  private readonly shareBtn: HTMLButtonElement;
  private readonly exportBtn: HTMLButtonElement;
  private readonly exportLabelEl: HTMLElement;
  private readonly libraryBtn: HTMLButtonElement;
  private readonly infoBtn: HTMLButtonElement;
  private readonly statusPill: HTMLElement;
  private readonly atmospherePill: HTMLElement;

  constructor(
    hotspots: readonly HotspotPreset[],
    initialHotspotId: HotspotId,
    callbacks: TopBarCallbacks,
    searchToggleBtn?: HTMLButtonElement,
  ) {
    this.element = document.createElement('header');
    this.element.id = 'top-bar';
    this.element.className =
      'fixed top-0 left-0 right-0 z-30 flex items-center justify-between gap-1.5 sm:gap-2 px-2 sm:px-3 md:px-4 pointer-events-none';
    this.element.style.paddingTop = 'calc(var(--safe-top) + 10px)';

    // Left cluster: brand + desktop sidebar toggle
    const leftGroup = document.createElement('div');
    leftGroup.className =
      'tactical-surface pointer-events-auto flex items-center gap-1.5 sm:gap-2 rounded-xl px-2 sm:px-2.5 h-11 shadow-lg shadow-black/40 shrink-0';

    const logoWrap = document.createElement('div');
    logoWrap.className = 'flex items-center gap-1.5 sm:gap-2 pr-0.5 sm:pr-1';
    const iconSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    iconSvg.setAttribute('viewBox', '0 0 24 24');
    iconSvg.setAttribute('class', 'w-4 h-4 sm:w-5 sm:h-5 shrink-0');
    iconSvg.setAttribute('fill', 'none');
    iconSvg.innerHTML =
      '<circle cx="12" cy="12" r="8" stroke="#475569" stroke-width="1.6"/>' +
      '<circle cx="12" cy="12" r="4" stroke="#10b981" stroke-width="1.6"/>' +
      '<path d="M12 12 18 6" stroke="#10b981" stroke-width="1.8" stroke-linecap="round"/>' +
      '<circle cx="12" cy="12" r="1.4" fill="#10b981"/>';

    const title = document.createElement('h1');
    title.className =
      'text-[11px] sm:text-[13px] font-semibold tracking-[0.12em] sm:tracking-[0.16em] text-slate-100 leading-none select-none';
    title.textContent = 'BLINDSPOT';

    logoWrap.append(iconSvg, title);

    this.sidebarToggleBtn = document.createElement('button');
    this.sidebarToggleBtn.id = 'toggle-sidebar-btn';
    this.sidebarToggleBtn.type = 'button';
    this.sidebarToggleBtn.setAttribute('aria-label', 'Toggle control panel');
    this.sidebarToggleBtn.setAttribute('aria-expanded', 'true');
    this.sidebarToggleBtn.className =
      'hidden md:inline-flex items-center justify-center w-8 h-8 rounded-lg text-emerald-300 bg-emerald-500/12 hover:bg-emerald-500/20 transition-colors cursor-pointer';
    this.sidebarToggleBtn.title = 'Toggle panel';
    this.sidebarToggleBtn.innerHTML =
      '<svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<rect x="3" y="4" width="18" height="16" rx="2"/>' +
      '<path d="M9 4v16"/>' +
      '</svg>';
    this.sidebarToggleBtn.addEventListener('click', () => {
      callbacks.onToggleSidebar();
    });

    const divider = document.createElement('span');
    divider.className = 'hidden md:block w-px h-5 bg-slate-600/40';

    leftGroup.append(logoWrap, divider, this.sidebarToggleBtn);

    // Right cluster: grouped global theater selector + Library / Share / Export / Info actions
    const rightGroup = document.createElement('div');
    rightGroup.className =
      'tactical-surface pointer-events-auto flex items-center gap-0.5 sm:gap-1 rounded-xl p-1 h-11 shadow-lg shadow-black/40 min-w-0';

    this.selectEl = document.createElement('select');
    this.selectEl.id = 'hotspot-select';
    this.selectEl.setAttribute('aria-label', 'Select theater hotspot');
    this.selectEl.className =
      'hotspot-select bg-transparent text-slate-100 text-[11px] sm:text-xs font-medium h-9 pl-2 pr-6 rounded-lg focus:outline-none focus:ring-1 focus:ring-emerald-500/60 cursor-pointer max-w-[104px] sm:max-w-[180px] lg:max-w-[220px] truncate';

    for (const region of THEATER_REGION_ORDER) {
      const group = document.createElement('optgroup');
      group.label = THEATER_REGION_LABELS[region];
      group.className = 'bg-[#0f141b] text-slate-300';
      for (const hotspot of hotspots) {
        if (hotspot.region !== region) continue;
        const opt = document.createElement('option');
        opt.value = hotspot.id;
        opt.textContent = hotspot.shortName;
        opt.className = 'bg-[#0f141b] text-slate-100';
        group.append(opt);
      }
      if (group.children.length > 0) {
        this.selectEl.append(group);
      }
    }

    this.selectEl.addEventListener('change', () => {
      const value = this.selectEl.value;
      if (isHotspotId(value)) {
        callbacks.onSelectHotspot(value);
      }
    });

    const actionDivider = document.createElement('span');
    actionDivider.className = 'w-px h-5 bg-slate-600/40 mx-0.5 shrink-0';

    this.shareBtn = document.createElement('button');
    this.shareBtn.id = 'share-scenario-btn';
    this.shareBtn.type = 'button';
    this.shareBtn.title = 'Copy shareable scenario link';
    this.shareBtn.setAttribute('aria-label', 'Share scenario link');
    this.shareBtn.className =
      'inline-flex items-center justify-center gap-1.5 min-w-[36px] h-9 px-1.5 sm:px-2.5 rounded-lg text-xs font-medium text-emerald-300 bg-emerald-500/12 border border-emerald-500/30 hover:bg-emerald-500/22 transition-colors cursor-pointer whitespace-nowrap shrink-0';
    this.shareBtn.innerHTML =
      '<svg viewBox="0 0 24 24" class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>' +
      '<line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>' +
      '</svg>' +
      '<span class="hidden sm:inline">Share</span>';
    this.shareBtn.addEventListener('click', () => {
      callbacks.onShare();
    });

    this.exportBtn = document.createElement('button');
    this.exportBtn.id = 'export-card-btn';
    this.exportBtn.type = 'button';
    this.exportBtn.title = 'Export 16:9 tactical PNG card';
    this.exportBtn.setAttribute('aria-label', 'Export tactical PNG card');
    this.exportBtn.className =
      'inline-flex items-center justify-center gap-1.5 min-w-[36px] h-9 px-1.5 md:px-2.5 rounded-lg text-xs font-medium text-slate-200 hover:text-white bg-white/5 hover:bg-white/12 border border-slate-600/40 transition-colors cursor-pointer whitespace-nowrap shrink-0';
    this.exportBtn.innerHTML =
      '<svg viewBox="0 0 24 24" class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>' +
      '<circle cx="12" cy="13" r="4"/>' +
      '</svg>';
    this.exportLabelEl = document.createElement('span');
    this.exportLabelEl.className = 'hidden md:inline';
    this.exportLabelEl.textContent = 'Export Card';
    this.exportBtn.append(this.exportLabelEl);
    this.exportBtn.addEventListener('click', () => {
      callbacks.onExportCard();
    });

    this.libraryBtn = document.createElement('button');
    this.libraryBtn.id = 'open-library-btn';
    this.libraryBtn.type = 'button';
    this.libraryBtn.title = 'Local Scenario Library & Starter Studies';
    this.libraryBtn.setAttribute('aria-label', 'Open Scenario Library');
    this.libraryBtn.className =
      'inline-flex items-center justify-center gap-1 min-w-[36px] h-9 px-1.5 sm:px-2 rounded-lg text-xs font-medium text-indigo-200 bg-indigo-500/14 hover:bg-indigo-500/24 border border-indigo-400/35 transition-colors cursor-pointer shrink-0';
    this.libraryBtn.innerHTML =
      '<svg viewBox="0 0 24 24" class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>' +
      '<path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>' +
      '</svg><span class="hidden md:inline">Library</span>';
    this.libraryBtn.addEventListener('click', () => {
      callbacks.onOpenLibrary();
    });

    this.infoBtn = document.createElement('button');
    this.infoBtn.id = 'info-modal-btn';
    this.infoBtn.type = 'button';
    this.infoBtn.title = 'Physics model & disclaimer';
    this.infoBtn.setAttribute('aria-label', 'Physics model and disclaimer');
    this.infoBtn.className =
      'inline-flex items-center justify-center min-w-[36px] h-9 px-1 rounded-lg text-xs font-semibold text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0';
    this.infoBtn.innerHTML =
      '<svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<circle cx="12" cy="12" r="9"/>' +
      '<path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2-3 4"/>' +
      '<line x1="12" y1="17" x2="12.01" y2="17"/>' +
      '</svg>';
    this.infoBtn.addEventListener('click', () => {
      callbacks.onOpenInfo();
    });

    rightGroup.append(this.selectEl, actionDivider, this.libraryBtn, this.shareBtn, this.exportBtn, this.infoBtn);
    this.element.append(leftGroup, rightGroup);

    // Floating single-instance map controls strip (Brochure Rings, 2D/3D Terrain, DEM status)
    this.controlsBar = document.createElement('div');
    this.controlsBar.id = 'map-controls-bar';
    this.controlsBar.className =
      'fixed z-20 flex flex-wrap items-center gap-1.5 pointer-events-none left-3 md:left-[364px] max-w-[calc(100vw-72px)] md:max-w-[calc(100vw-440px)]';
    this.controlsBar.style.top = 'calc(var(--top-bar-height) + var(--safe-top) + 12px)';
    this.controlsBar.style.transition = 'left 220ms cubic-bezier(0.22, 1, 0.36, 1)';

    this.brochureBtn = document.createElement('button');
    this.brochureBtn.id = 'toggle-brochure-btn';
    this.brochureBtn.type = 'button';
    this.brochureBtn.textContent = 'Brochure';
    this.brochureBtn.title = 'Toggle dashed red flat-Earth brochure range rings';
    this.brochureBtn.addEventListener('click', () => {
      callbacks.onToggleBrochure();
    });

    this.terrain3dBtn = document.createElement('button');
    this.terrain3dBtn.id = 'terrain-3d-btn';
    this.terrain3dBtn.type = 'button';
    this.terrain3dBtn.textContent = '2D / 3D';
    this.terrain3dBtn.title = 'Toggle 3D Terrarium DEM terrain (1.4× relief · right-drag / two-finger tilt)';
    this.terrain3dBtn.addEventListener('click', () => {
      callbacks.onToggle3D();
    });

    this.strategicBtn = document.createElement('button');
    this.strategicBtn.id = 'strategic-overview-btn';
    this.strategicBtn.type = 'button';
    this.strategicBtn.textContent = 'Theater Map';
    this.strategicBtn.title = 'Toggle South Asia Strategic IADS Overview (India · Pakistan · China WTC)';
    this.strategicBtn.addEventListener('click', () => {
      callbacks.onToggleStrategicOverview();
    });

    this.displayModeBtn = document.createElement('button');
    this.displayModeBtn.id = 'map-display-btn';
    this.displayModeBtn.type = 'button';
    this.displayModeBtn.title = 'Cycle map display: Full HUD → Clean Map (Hide Labels) → Cinematic';
    this.displayModeBtn.addEventListener('click', () => {
      callbacks.onCycleMapDisplayMode();
    });

    this.statusPill = document.createElement('div');
    this.statusPill.id = 'viewshed-status';
    this.statusPill.setAttribute('aria-live', 'polite');
    this.statusPill.className =
      'tactical-surface pointer-events-auto font-mono-tabular flex items-center h-9 px-2.5 rounded-lg text-[10px] text-slate-300 shadow-lg shadow-black/40 whitespace-nowrap';
    this.statusPill.textContent = 'DEM READY';

    this.atmospherePill = document.createElement('div');
    this.atmospherePill.id = 'atmosphere-status-pill';
    this.atmospherePill.hidden = true;
    this.atmospherePill.className =
      'tactical-surface pointer-events-auto font-mono-tabular flex items-center h-9 px-2.5 rounded-lg text-[10px] font-semibold shadow-lg shadow-black/40 whitespace-nowrap';

    const terrain3dHelpBtn = createHelpButton('terrain_3d', 'desktop');
    terrain3dHelpBtn.classList.add('pointer-events-auto', 'hidden', 'sm:inline-flex');

    if (searchToggleBtn) {
      this.controlsBar.append(
        this.strategicBtn,
        this.brochureBtn,
        this.terrain3dBtn,
        terrain3dHelpBtn,
        this.displayModeBtn,
        searchToggleBtn,
        this.statusPill,
        this.atmospherePill,
      );
    } else {
      this.controlsBar.append(
        this.strategicBtn,
        this.brochureBtn,
        this.terrain3dBtn,
        terrain3dHelpBtn,
        this.displayModeBtn,
        this.statusPill,
        this.atmospherePill,
      );
    }

    this.setActiveHotspot(initialHotspotId);
    this.setStrategicActive(false);
    this.setBrochureActive(true);
    this.setTerrain3DActive(false);
    this.setMapDisplayMode('full');
    this.setAtmosphere('standard');
  }

  setExportingCard(busy: boolean): void {
    this.exportBtn.disabled = busy;
    this.exportBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
    this.exportLabelEl.textContent = busy ? 'Exporting…' : 'Export Card';
    this.exportBtn.style.opacity = busy ? '0.6' : '1';
  }

  setActiveHotspot(hotspotId: HotspotId): void {
    this.selectEl.value = hotspotId;
  }

  setSidebarExpanded(expanded: boolean): void {
    this.sidebarToggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    this.sidebarToggleBtn.className = expanded
      ? 'hidden md:inline-flex items-center justify-center w-8 h-8 rounded-lg text-emerald-300 bg-emerald-500/12 hover:bg-emerald-500/20 transition-colors cursor-pointer'
      : 'hidden md:inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer';

    if (window.matchMedia('(min-width: 768px)').matches) {
      this.controlsBar.style.left = expanded ? '364px' : '12px';
    } else {
      this.controlsBar.style.left = '12px';
    }
  }

  setStrategicActive(active: boolean): void {
    this.strategicBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    this.strategicBtn.textContent = active ? 'Theater Map ●' : 'Theater Map';
    this.strategicBtn.className = active
      ? 'tactical-surface pointer-events-auto min-h-[38px] md:min-h-[36px] px-2.5 rounded-lg text-[11px] font-semibold tracking-wide transition-colors cursor-pointer text-amber-200 border border-amber-400/55 bg-amber-500/18 shadow-lg shadow-black/40 whitespace-nowrap'
      : 'tactical-surface pointer-events-auto min-h-[38px] md:min-h-[36px] px-2.5 rounded-lg text-[11px] font-medium tracking-wide transition-colors cursor-pointer text-slate-200 hover:text-white border border-slate-600/45 hover:bg-white/8 shadow-lg shadow-black/40 whitespace-nowrap';
  }

  setBrochureActive(active: boolean): void {
    this.brochureBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    this.brochureBtn.className = active
      ? 'tactical-surface pointer-events-auto min-h-[38px] md:min-h-[36px] px-2.5 rounded-lg text-[11px] font-medium tracking-wide transition-colors cursor-pointer text-red-300 border border-red-500/45 bg-red-500/12 shadow-lg shadow-black/40 whitespace-nowrap'
      : 'tactical-surface pointer-events-auto min-h-[38px] md:min-h-[36px] px-2.5 rounded-lg text-[11px] font-medium tracking-wide transition-colors cursor-pointer text-slate-300 hover:text-white hover:bg-white/8 shadow-lg shadow-black/40 whitespace-nowrap';
  }

  setTerrain3DActive(active: boolean): void {
    this.terrain3dBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    this.terrain3dBtn.textContent = active ? '3D ON' : '2D / 3D';
    this.terrain3dBtn.className = active
      ? 'tactical-surface pointer-events-auto min-h-[38px] md:min-h-[36px] px-2.5 rounded-lg text-[11px] font-semibold tracking-wide transition-colors cursor-pointer text-cyan-200 border border-cyan-400/55 bg-cyan-500/18 shadow-lg shadow-black/40 whitespace-nowrap'
      : 'tactical-surface pointer-events-auto min-h-[38px] md:min-h-[36px] px-2.5 rounded-lg text-[11px] font-medium tracking-wide transition-colors cursor-pointer text-slate-300 hover:text-white hover:bg-white/8 shadow-lg shadow-black/40 whitespace-nowrap';
  }

  setMapDisplayMode(mode: MapDisplayMode): void {
    this.displayModeBtn.dataset['mode'] = mode;
    if (mode === 'clean_labels') {
      this.displayModeBtn.textContent = 'Clean Map';
      this.displayModeBtn.setAttribute('aria-pressed', 'true');
      this.displayModeBtn.className =
        'tactical-surface pointer-events-auto min-h-[38px] md:min-h-[36px] px-2.5 rounded-lg text-[11px] font-semibold tracking-wide transition-colors cursor-pointer text-emerald-200 border border-emerald-400/50 bg-emerald-500/15 shadow-lg shadow-black/40 whitespace-nowrap';
    } else if (mode === 'cinematic') {
      this.displayModeBtn.textContent = 'Cinematic';
      this.displayModeBtn.setAttribute('aria-pressed', 'true');
      this.displayModeBtn.className =
        'tactical-surface pointer-events-auto min-h-[38px] md:min-h-[36px] px-2.5 rounded-lg text-[11px] font-semibold tracking-wide transition-colors cursor-pointer text-fuchsia-200 border border-fuchsia-400/55 bg-fuchsia-500/16 shadow-lg shadow-black/40 whitespace-nowrap';
    } else {
      this.displayModeBtn.textContent = 'Full HUD';
      this.displayModeBtn.setAttribute('aria-pressed', 'false');
      this.displayModeBtn.className =
        'tactical-surface pointer-events-auto min-h-[38px] md:min-h-[36px] px-2.5 rounded-lg text-[11px] font-medium tracking-wide transition-colors cursor-pointer text-slate-300 hover:text-white hover:bg-white/8 shadow-lg shadow-black/40 whitespace-nowrap';
    }
  }

  setAtmosphere(atmosphere: AtmospherePreset): void {
    if (atmosphere === 'standard') {
      this.atmospherePill.hidden = true;
      return;
    }
    const params = getAtmosphereParams(atmosphere);
    this.atmospherePill.hidden = false;
    this.atmospherePill.textContent = params.shortLabel;
    this.atmospherePill.title = params.label;
    this.atmospherePill.className =
      atmosphere === 'maritime_ducting'
        ? 'tactical-surface pointer-events-auto font-mono-tabular flex items-center h-9 px-2.5 rounded-lg text-[10px] font-semibold text-cyan-200 border border-cyan-400/50 bg-cyan-500/14 shadow-lg shadow-black/40 whitespace-nowrap'
        : 'tactical-surface pointer-events-auto font-mono-tabular flex items-center h-9 px-2.5 rounded-lg text-[10px] font-semibold text-amber-200 border border-amber-400/50 bg-amber-500/14 shadow-lg shadow-black/40 whitespace-nowrap';
  }

  setViewshedStatus(text: string, tone: 'neutral' | 'computing' | 'warning' = 'neutral'): void {
    this.statusPill.textContent = text;
    if (tone === 'computing') {
      this.statusPill.className =
        'tactical-surface pointer-events-auto font-mono-tabular flex items-center h-9 px-2.5 rounded-lg text-[10px] text-emerald-300 border border-emerald-500/35 shadow-lg shadow-black/40 whitespace-nowrap';
    } else if (tone === 'warning') {
      this.statusPill.className =
        'tactical-surface pointer-events-auto font-mono-tabular flex items-center h-9 px-2.5 rounded-lg text-[10px] text-amber-300 border border-amber-500/40 shadow-lg shadow-black/40 whitespace-nowrap';
    } else {
      this.statusPill.className =
        'tactical-surface pointer-events-auto font-mono-tabular flex items-center h-9 px-2.5 rounded-lg text-[10px] text-slate-300 shadow-lg shadow-black/40 whitespace-nowrap';
    }
  }
}
