import { isHotspotId } from '../data';
import type { HotspotId, HotspotPreset } from '../types';

export interface TopBarCallbacks {
  readonly onSelectHotspot: (hotspotId: HotspotId) => void;
  readonly onToggleSidebar: () => void;
}

export class TopBar {
  readonly element: HTMLElement;
  private readonly selectEl: HTMLSelectElement;
  private readonly pillButtons = new Map<HotspotId, HTMLButtonElement>();
  private readonly sidebarToggleBtn: HTMLButtonElement;

  constructor(
    hotspots: readonly HotspotPreset[],
    initialHotspotId: HotspotId,
    callbacks: TopBarCallbacks,
  ) {
    this.element = document.createElement('header');
    this.element.id = 'top-bar';
    this.element.className =
      'fixed top-0 left-0 right-0 z-30 flex items-center justify-between gap-2 px-3 md:px-4 pointer-events-none';
    this.element.style.paddingTop = 'calc(var(--safe-top) + 10px)';

    // Left cluster: brand + desktop sidebar toggle
    const leftGroup = document.createElement('div');
    leftGroup.className =
      'tactical-surface pointer-events-auto flex items-center gap-2 rounded-xl px-2.5 h-11 shadow-lg shadow-black/40 shrink-0';

    const logoWrap = document.createElement('div');
    logoWrap.className = 'flex items-center gap-2 pr-1';
    const iconSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    iconSvg.setAttribute('viewBox', '0 0 24 24');
    iconSvg.setAttribute('class', 'w-5 h-5 shrink-0');
    iconSvg.setAttribute('fill', 'none');
    iconSvg.innerHTML =
      '<circle cx="12" cy="12" r="8" stroke="#475569" stroke-width="1.6"/>' +
      '<circle cx="12" cy="12" r="4" stroke="#10b981" stroke-width="1.6"/>' +
      '<path d="M12 12 18 6" stroke="#10b981" stroke-width="1.8" stroke-linecap="round"/>' +
      '<circle cx="12" cy="12" r="1.4" fill="#10b981"/>';

    const title = document.createElement('h1');
    title.className =
      'text-[13px] font-semibold tracking-[0.16em] text-slate-100 leading-none select-none';
    title.textContent = 'BLINDSPOT';

    logoWrap.append(iconSvg, title);

    this.sidebarToggleBtn = document.createElement('button');
    this.sidebarToggleBtn.id = 'toggle-sidebar-btn';
    this.sidebarToggleBtn.type = 'button';
    this.sidebarToggleBtn.setAttribute('aria-label', 'Toggle control panel');
    this.sidebarToggleBtn.setAttribute('aria-expanded', 'true');
    this.sidebarToggleBtn.className =
      'hidden md:inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer';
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

    // Right/center cluster: desktop hotspot quick buttons + mobile select
    const rightGroup = document.createElement('div');
    rightGroup.className =
      'tactical-surface pointer-events-auto flex items-center gap-1 rounded-xl p-1 h-11 shadow-lg shadow-black/40 min-w-0';

    // Desktop quick pills
    const pillsRow = document.createElement('div');
    pillsRow.className = 'hidden lg:flex items-center gap-1';
    pillsRow.setAttribute('role', 'group');
    pillsRow.setAttribute('aria-label', 'Hotspot presets');

    for (const hotspot of hotspots) {
      const btn = document.createElement('button');
      btn.id = `hotspot-btn-${hotspot.id}`;
      btn.type = 'button';
      btn.textContent = hotspot.shortName;
      btn.className =
        'px-3 h-9 rounded-lg text-xs font-medium tracking-wide transition-colors cursor-pointer whitespace-nowrap';
      btn.addEventListener('click', () => {
        callbacks.onSelectHotspot(hotspot.id);
      });
      this.pillButtons.set(hotspot.id, btn);
      pillsRow.append(btn);
    }

    // Mobile & medium-width accessible select (>= 44px touch area via outer bar height)
    this.selectEl = document.createElement('select');
    this.selectEl.id = 'hotspot-select';
    this.selectEl.setAttribute('aria-label', 'Select theater hotspot');
    this.selectEl.className =
      'hotspot-select lg:hidden bg-transparent text-slate-100 text-xs font-medium h-9 px-2.5 rounded-lg focus:outline-none focus:ring-1 focus:ring-emerald-500/60 cursor-pointer max-w-[170px] truncate';

    for (const hotspot of hotspots) {
      const opt = document.createElement('option');
      opt.value = hotspot.id;
      opt.textContent = hotspot.name;
      opt.className = 'bg-[#0f141b] text-slate-100';
      this.selectEl.append(opt);
    }

    this.selectEl.addEventListener('change', () => {
      const value = this.selectEl.value;
      if (isHotspotId(value)) {
        callbacks.onSelectHotspot(value);
      }
    });

    rightGroup.append(pillsRow, this.selectEl);
    this.element.append(leftGroup, rightGroup);

    this.setActiveHotspot(initialHotspotId);
  }

  setActiveHotspot(hotspotId: HotspotId): void {
    this.selectEl.value = hotspotId;
    for (const [id, btn] of this.pillButtons.entries()) {
      const active = id === hotspotId;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.className = active
        ? 'px-3 h-9 rounded-lg text-xs font-medium tracking-wide transition-colors cursor-pointer whitespace-nowrap bg-emerald-500/18 text-emerald-300 border border-emerald-500/35'
        : 'px-3 h-9 rounded-lg text-xs font-medium tracking-wide transition-colors cursor-pointer whitespace-nowrap text-slate-300 hover:text-white hover:bg-white/8 border border-transparent';
    }
  }

  setSidebarExpanded(expanded: boolean): void {
    this.sidebarToggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    this.sidebarToggleBtn.className = expanded
      ? 'hidden md:inline-flex items-center justify-center w-8 h-8 rounded-lg text-emerald-300 bg-emerald-500/12 hover:bg-emerald-500/20 transition-colors cursor-pointer'
      : 'hidden md:inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer';
  }
}
