import {
  STRATEGIC_COUNTRY_SUMMARIES,
  STRATEGIC_FACTION_COLORS,
  STRATEGIC_OSINT_DISCLAIMER,
  STRATEGIC_QUICK_JUMPS,
  STRATEGIC_SITES,
  STRATEGIC_TIER_LABELS,
  type StrategicDeploymentSite,
  type StrategicFaction,
  type StrategicQuickJump,
} from '../data';
import type { StrategicFilterState } from '../map/strategicLayer';
import type { StrategicTier } from '../types';
import { createHelpButton } from './helpPopover';

export interface StrategicHudCallbacks {
  readonly onChangeFilters: (next: StrategicFilterState) => void;
  readonly onFocusDefend: (targetId: string, hotspotId: StrategicDeploymentSite['linkedHotspotId']) => void;
  readonly onPlanStrike: (targetId: string, hotspotId: StrategicDeploymentSite['linkedHotspotId']) => void;
  readonly onDismissSiteCard: () => void;
}

const FACTIONS: readonly { readonly id: StrategicFaction; readonly label: string }[] = [
  { id: 'india', label: 'India' },
  { id: 'pakistan', label: 'Pakistan' },
  { id: 'china', label: 'China WTC' },
];

const TIERS: readonly StrategicTier[] = [
  'strategic_bmd',
  'medium_sam',
  'shorad_cuas',
  'sensor_c2',
];

/**
 * Collapsible South Asia Force-Balance HUD & Interactive Site Tactical Card for
 * Milestone 15 Strategic Overview mode. Desktop docks on the left below the map controls
 * strip; mobile (390×844) collapses to a sleek bottom pill with zero horizontal overflow.
 */
export class StrategicHud {
  readonly rootEl: HTMLElement;
  private readonly panelEl: HTMLElement;
  private readonly mobilePillBtn: HTMLButtonElement;
  private readonly siteCardEl: HTMLElement;

  private readonly factionBtns = new Map<StrategicFaction, HTMLButtonElement>();
  private readonly tierBtns = new Map<StrategicTier, HTMLButtonElement>();
  private readonly envToggleBtn: HTMLButtonElement;
  private readonly visibleCountEl: HTMLElement;

  private readonly callbacks: StrategicHudCallbacks;
  private filters: StrategicFilterState;
  private visible = false;
  private mobileExpanded = false;

  constructor(initialFilters: StrategicFilterState, callbacks: StrategicHudCallbacks) {
    this.filters = initialFilters;
    this.callbacks = callbacks;

    this.rootEl = document.createElement('div');
    this.rootEl.id = 'strategic-hud-root';
    this.rootEl.hidden = true;

    // 1. Mobile collapsed pill (< 768px)
    this.mobilePillBtn = document.createElement('button');
    this.mobilePillBtn.id = 'strategic-hud-mobile-toggle';
    this.mobilePillBtn.type = 'button';
    this.mobilePillBtn.className =
      'md:hidden fixed z-30 left-3 right-3 bottom-3 min-h-[44px] px-3.5 rounded-xl tactical-surface border border-cyan-500/40 shadow-xl shadow-black/60 flex items-center justify-between gap-2 text-xs font-semibold text-slate-100 cursor-pointer';
    this.mobilePillBtn.style.marginBottom = 'var(--safe-bottom)';
    this.mobilePillBtn.addEventListener('click', () => {
      this.mobileExpanded = !this.mobileExpanded;
      this.syncLayout();
    });

    // 2. Force-Balance Drawer (left panel on desktop, bottom drawer on mobile when expanded)
    this.panelEl = document.createElement('aside');
    this.panelEl.id = 'strategic-hud';
    this.panelEl.setAttribute('aria-label', 'South Asia Strategic IADS Force Balance');
    this.panelEl.className =
      'tactical-surface fixed z-30 flex flex-col rounded-2xl border border-slate-700/55 shadow-2xl shadow-black/65 overflow-hidden left-2 right-2 bottom-16 max-h-[64dvh] md:left-3 md:right-auto md:bottom-4 md:w-[348px] md:max-h-[calc(100dvh-128px)]';
    this.panelEl.style.top = '';

    // Header
    const header = document.createElement('div');
    header.className =
      'flex items-center justify-between gap-2 px-3.5 py-2.5 border-b panel-divider bg-black/30 shrink-0';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'min-w-0';
    const titleRow = document.createElement('div');
    titleRow.className = 'flex items-center gap-1';
    const h2 = document.createElement('h2');
    h2.className = 'text-xs font-semibold uppercase tracking-[0.12em] text-slate-100 truncate';
    h2.textContent = 'South Asia Strategic IADS';
    titleRow.append(
      h2,
      createHelpButton('strategic_overview', 'desktop'),
      createHelpButton('cuas_ew_dome', 'desktop'),
    );

    this.visibleCountEl = document.createElement('div');
    this.visibleCountEl.id = 'strategic-visible-count';
    this.visibleCountEl.className = 'font-mono-tabular text-[10px] text-cyan-300 mt-0.5';
    titleWrap.append(titleRow, this.visibleCountEl);

    const mobileCollapseBtn = document.createElement('button');
    mobileCollapseBtn.type = 'button';
    mobileCollapseBtn.textContent = 'Hide';
    mobileCollapseBtn.className =
      'md:hidden min-h-[34px] px-2.5 rounded-lg text-[11px] font-medium text-slate-300 bg-slate-800/80 border border-slate-600/50 cursor-pointer shrink-0';
    mobileCollapseBtn.addEventListener('click', () => {
      this.mobileExpanded = false;
      this.syncLayout();
    });

    header.append(titleWrap, mobileCollapseBtn);

    // Scrollable body
    const body = document.createElement('div');
    body.className = 'tactical-scroll flex-1 overflow-y-auto px-3 py-2.5 space-y-2.5';

    // Explicit OSINT disclaimer pill
    const disclaimer = document.createElement('div');
    disclaimer.id = 'strategic-osint-disclaimer';
    disclaimer.className =
      'rounded-lg bg-amber-500/10 border border-amber-500/35 px-2.5 py-1.5 text-[10px] leading-snug text-amber-200/95';
    disclaimer.textContent = STRATEGIC_OSINT_DISCLAIMER;

    // Country Filter Pills
    const countryBox = document.createElement('div');
    countryBox.className = 'space-y-1.5';
    const countryLbl = document.createElement('div');
    countryLbl.className = 'text-[10px] font-semibold uppercase tracking-wider text-slate-400';
    countryLbl.textContent = 'Filter Nations (2026 Fielded)';
    const countryRow = document.createElement('div');
    countryRow.className = 'grid grid-cols-3 gap-1.5';

    for (const f of FACTIONS) {
      const count = STRATEGIC_SITES.filter((s) => s.faction === f.id).length;
      const btn = document.createElement('button');
      btn.id = `strategic-filter-${f.id}`;
      btn.type = 'button';
      btn.textContent = `${f.label} (${count})`;
      btn.addEventListener('click', () => {
        const nextFactions = {
          ...this.filters.factions,
          [f.id]: !this.filters.factions[f.id],
        };
        this.callbacks.onChangeFilters({ ...this.filters, factions: nextFactions });
      });
      this.factionBtns.set(f.id, btn);
      countryRow.append(btn);
    }
    countryBox.append(countryLbl, countryRow);

    // Defense Tier Filter Pills + Range Envelopes Toggle
    const tierBox = document.createElement('div');
    tierBox.className = 'space-y-1.5';
    const tierHead = document.createElement('div');
    tierHead.className = 'flex items-center justify-between gap-2';
    const tierLbl = document.createElement('span');
    tierLbl.className = 'text-[10px] font-semibold uppercase tracking-wider text-slate-400';
    tierLbl.textContent = 'Defense Tiers';

    this.envToggleBtn = document.createElement('button');
    this.envToggleBtn.id = 'strategic-envelopes-toggle';
    this.envToggleBtn.type = 'button';
    this.envToggleBtn.textContent = 'Range Rings';
    this.envToggleBtn.addEventListener('click', () => {
      this.callbacks.onChangeFilters({
        ...this.filters,
        showEnvelopes: !this.filters.showEnvelopes,
      });
    });
    tierHead.append(tierLbl, this.envToggleBtn);

    const tierGrid = document.createElement('div');
    tierGrid.className = 'grid grid-cols-2 gap-1.5';
    for (const tier of TIERS) {
      const btn = document.createElement('button');
      btn.id = `strategic-tier-${tier}`;
      btn.type = 'button';
      btn.textContent = STRATEGIC_TIER_LABELS[tier];
      btn.addEventListener('click', () => {
        const nextTiers = {
          ...this.filters.tiers,
          [tier]: !this.filters.tiers[tier],
        };
        this.callbacks.onChangeFilters({ ...this.filters, tiers: nextTiers });
      });
      this.tierBtns.set(tier, btn);
      tierGrid.append(btn);
    }
    tierBox.append(tierHead, tierGrid);

    // 3 Country Force-Balance Summary Cards
    const summaryStack = document.createElement('div');
    summaryStack.className = 'space-y-1.5';
    for (const summary of STRATEGIC_COUNTRY_SUMMARIES) {
      const card = document.createElement('div');
      card.id = `strategic-summary-${summary.faction}`;
      card.className = 'rounded-xl bg-slate-900/75 border border-slate-700/50 p-2.5 space-y-1.5';

      const head = document.createElement('div');
      head.className = 'flex items-center justify-between gap-2';
      const left = document.createElement('div');
      left.className = 'flex items-center gap-1.5 min-w-0';
      const dot = document.createElement('span');
      dot.className = 'w-2.5 h-2.5 rounded-full shrink-0';
      dot.style.backgroundColor = summary.colorHex;
      const name = document.createElement('span');
      name.className = 'text-[11px] font-semibold text-slate-100 truncate';
      name.textContent = summary.title;
      left.append(dot, name);

      const total =
        summary.tierCounts.strategic_bmd +
        summary.tierCounts.medium_sam +
        summary.tierCounts.shorad_cuas +
        summary.tierCounts.sensor_c2;
      const badge = document.createElement('span');
      badge.className = 'font-mono-tabular text-[10px] text-slate-300 shrink-0';
      badge.textContent = `${total} hubs`;
      head.append(left, badge);

      const countsRow = document.createElement('div');
      countsRow.className = 'flex flex-wrap gap-1 font-mono-tabular text-[9px] text-slate-300';
      const pills = [
        `LR/BMD ${summary.tierCounts.strategic_bmd}`,
        `MR ${summary.tierCounts.medium_sam}`,
        `SHORAD/C-UAS ${summary.tierCounts.shorad_cuas}`,
        `C2/ISR ${summary.tierCounts.sensor_c2}`,
      ];
      for (const p of pills) {
        const sp = document.createElement('span');
        sp.className = 'px-1.5 py-0.5 rounded bg-black/35 border border-slate-700/50';
        sp.textContent = p;
        countsRow.append(sp);
      }

      const c2Line = document.createElement('div');
      c2Line.className = 'text-[10px] leading-snug text-cyan-200/90';
      c2Line.textContent = `C2: ${summary.c2ArchitectureNote}`;

      const noteLine = document.createElement('div');
      noteLine.className = 'text-[10px] leading-snug text-slate-400';
      noteLine.textContent = summary.highlights.join(' · ');

      card.append(head, countsRow, c2Line, noteLine);
      summaryStack.append(card);
    }

    // Quick-Jump Tactical Scenario Buttons
    const qjBox = document.createElement('div');
    qjBox.className = 'space-y-1.5 pt-0.5';
    const qjLbl = document.createElement('div');
    qjLbl.className = 'text-[10px] font-semibold uppercase tracking-wider text-slate-400';
    qjLbl.textContent = 'Instant Tactical Drill-Down';
    const qjGrid = document.createElement('div');
    qjGrid.className = 'space-y-1.5';

    for (const qj of STRATEGIC_QUICK_JUMPS) {
      qjGrid.append(this.buildQuickJumpBtn(qj));
    }
    qjBox.append(qjLbl, qjGrid);

    body.append(disclaimer, countryBox, tierBox, summaryStack, qjBox);
    this.panelEl.append(header, body);

    // 3. Site Tactical Card (opens on site tap/click)
    this.siteCardEl = document.createElement('section');
    this.siteCardEl.id = 'strategic-site-card';
    this.siteCardEl.hidden = true;
    this.siteCardEl.setAttribute('aria-label', 'Strategic Site Details');
    this.siteCardEl.className =
      'tactical-surface fixed z-40 rounded-2xl border border-cyan-500/45 shadow-2xl shadow-black/75 p-3.5 space-y-2.5 left-2 right-2 bottom-16 md:left-auto md:right-4 md:bottom-5 md:w-[340px]';

    this.rootEl.append(this.panelEl, this.mobilePillBtn, this.siteCardEl);

    window.addEventListener('resize', this.handleResize);
    this.syncFiltersUI();
    this.syncLayout();
  }

  private readonly handleResize = (): void => {
    this.syncLayout();
  };

  private buildQuickJumpBtn(qj: StrategicQuickJump): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.id = `strategic-qj-${qj.id}`;
    btn.type = 'button';
    const isStrike = qj.mode === 'strike';
    btn.className = isStrike
      ? 'w-full min-h-[40px] px-2.5 py-1.5 rounded-xl text-left text-[11px] font-semibold bg-amber-500/14 text-amber-100 border border-amber-500/40 hover:bg-amber-500/24 flex items-center justify-between gap-2 cursor-pointer transition-colors'
      : 'w-full min-h-[40px] px-2.5 py-1.5 rounded-xl text-left text-[11px] font-semibold bg-cyan-500/14 text-cyan-100 border border-cyan-500/40 hover:bg-cyan-500/24 flex items-center justify-between gap-2 cursor-pointer transition-colors';

    const lbl = document.createElement('span');
    lbl.className = 'truncate';
    lbl.textContent = qj.label;
    const tag = document.createElement('span');
    tag.className = 'font-mono-tabular text-[9px] uppercase px-1.5 py-0.5 rounded bg-black/35 shrink-0';
    tag.textContent = isStrike ? 'STRIKE →' : 'DEFEND →';
    btn.append(lbl, tag);

    btn.addEventListener('click', () => {
      if (qj.mode === 'strike') {
        this.callbacks.onPlanStrike(qj.targetId, qj.hotspotId);
      } else {
        this.callbacks.onFocusDefend(qj.targetId, qj.hotspotId);
      }
    });
    return btn;
  }

  private syncLayout(): void {
    this.rootEl.hidden = !this.visible;
    if (!this.visible) return;

    const isDesktop = window.matchMedia('(min-width: 768px)').matches;
    if (isDesktop) {
      this.panelEl.hidden = false;
      this.panelEl.style.top = 'calc(var(--top-bar-height) + var(--safe-top) + 62px)';
    } else {
      this.panelEl.style.top = '';
      this.panelEl.hidden = !this.mobileExpanded;
    }

    const activeCount = STRATEGIC_SITES.filter(
      (s) => this.filters.factions[s.faction] && this.filters.tiers[s.tier],
    ).length;
    this.mobilePillBtn.innerHTML =
      `<span class="truncate">South Asia IADS · <span class="font-mono-tabular text-cyan-300">${activeCount} Sites</span></span>` +
      `<span class="font-mono-tabular text-[10px] text-slate-300 shrink-0">${this.mobileExpanded ? 'Close ▼' : 'Filters & Intel ▲'}</span>`;
  }

  private syncFiltersUI(): void {
    const activeCount = STRATEGIC_SITES.filter(
      (s) => this.filters.factions[s.faction] && this.filters.tiers[s.tier],
    ).length;
    this.visibleCountEl.textContent = `${activeCount}/${STRATEGIC_SITES.length} sites visible · click any hub`;

    for (const f of FACTIONS) {
      const btn = this.factionBtns.get(f.id);
      if (!btn) continue;
      const on = this.filters.factions[f.id];
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      const color = STRATEGIC_FACTION_COLORS[f.id];
      btn.style.borderColor = on ? color : '';
      btn.className = on
        ? 'min-h-[36px] px-1.5 rounded-lg text-[10px] font-semibold text-slate-100 bg-slate-800/95 border cursor-pointer truncate'
        : 'min-h-[36px] px-1.5 rounded-lg text-[10px] font-medium text-slate-500 bg-slate-900/60 border border-slate-700/45 hover:text-slate-300 cursor-pointer truncate';
    }

    for (const tier of TIERS) {
      const btn = this.tierBtns.get(tier);
      if (!btn) continue;
      const on = this.filters.tiers[tier];
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.className = on
        ? 'min-h-[34px] px-2 rounded-lg text-[10px] font-semibold bg-cyan-500/18 text-cyan-100 border border-cyan-400/50 cursor-pointer truncate'
        : 'min-h-[34px] px-2 rounded-lg text-[10px] font-medium text-slate-500 bg-slate-900/60 border border-slate-700/45 hover:text-slate-300 cursor-pointer truncate';
    }

    this.envToggleBtn.setAttribute('aria-pressed', this.filters.showEnvelopes ? 'true' : 'false');
    this.envToggleBtn.className = this.filters.showEnvelopes
      ? 'min-h-[26px] px-2 rounded-md font-mono-tabular text-[10px] font-semibold bg-emerald-500/18 text-emerald-200 border border-emerald-400/45 cursor-pointer'
      : 'min-h-[26px] px-2 rounded-md font-mono-tabular text-[10px] text-slate-400 bg-slate-800/80 border border-slate-700/50 cursor-pointer';

    this.syncLayout();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (!visible) {
      this.mobileExpanded = false;
      this.setSelectedSite(null);
    }
    this.syncLayout();
  }

  setFilters(filters: StrategicFilterState): void {
    this.filters = filters;
    this.syncFiltersUI();
  }

  setSelectedSite(site: StrategicDeploymentSite | null): void {
    if (!site || !this.visible) {
      this.siteCardEl.hidden = true;
      this.siteCardEl.replaceChildren();
      return;
    }

    this.siteCardEl.hidden = false;
    const color = STRATEGIC_FACTION_COLORS[site.faction];
    const factionLabel =
      site.faction === 'india'
        ? 'INDIA'
        : site.faction === 'pakistan'
          ? 'PAKISTAN'
          : 'CHINA WTC';

    const top = document.createElement('div');
    top.className = 'flex items-start justify-between gap-2';

    const titleBlock = document.createElement('div');
    titleBlock.className = 'min-w-0';
    const badges = document.createElement('div');
    badges.className = 'flex flex-wrap items-center gap-1.5 mb-1';
    const fBadge = document.createElement('span');
    fBadge.className = 'font-mono-tabular text-[9px] font-bold px-1.5 py-0.5 rounded bg-black/40 border';
    fBadge.style.color = color;
    fBadge.style.borderColor = color;
    fBadge.textContent = factionLabel;
    const tBadge = document.createElement('span');
    tBadge.className =
      'font-mono-tabular text-[9px] font-semibold px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-600/50';
    tBadge.textContent = `${STRATEGIC_TIER_LABELS[site.tier]} · ${site.envelopeRangeKm} km`;
    badges.append(fBadge, tBadge);

    const h3 = document.createElement('h3');
    h3.className = 'text-xs font-semibold text-slate-100 leading-snug';
    h3.textContent = site.name;

    const sub = document.createElement('div');
    sub.className = 'text-[10px] text-slate-400';
    sub.textContent = site.sectorLabel;
    titleBlock.append(badges, h3, sub);

    const closeBtn = document.createElement('button');
    closeBtn.id = 'strategic-site-card-close';
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close site details');
    closeBtn.textContent = '×';
    closeBtn.className =
      'w-8 h-8 rounded-lg bg-slate-800/80 text-slate-300 hover:text-white border border-slate-600/45 text-base leading-none cursor-pointer shrink-0';
    closeBtn.addEventListener('click', () => {
      this.callbacks.onDismissSiteCard();
    });

    top.append(titleBlock, closeBtn);

    const sysWrap = document.createElement('div');
    sysWrap.className = 'flex flex-wrap gap-1';
    for (const sys of site.hubSystemsSummary) {
      const chip = document.createElement('span');
      chip.className =
        'font-mono-tabular text-[9px] px-1.5 py-0.5 rounded bg-slate-900/90 border border-slate-700/60 text-slate-200';
      chip.textContent = sys;
      sysWrap.append(chip);
    }

    const note = document.createElement('p');
    note.className = 'text-[11px] leading-relaxed text-slate-300';
    note.textContent = site.estimatedInventoryNote;

    const actions = document.createElement('div');
    actions.className = 'grid grid-cols-2 gap-1.5 pt-0.5';

    const defendBtn = document.createElement('button');
    defendBtn.id = 'strategic-focus-defend-btn';
    defendBtn.type = 'button';
    defendBtn.textContent = 'Focus & Defend Sector';
    defendBtn.className =
      'min-h-[42px] px-2 rounded-xl text-[11px] font-semibold bg-cyan-500/20 text-cyan-100 border border-cyan-400/50 hover:bg-cyan-500/30 cursor-pointer';
    defendBtn.addEventListener('click', () => {
      this.callbacks.onFocusDefend(site.linkedTargetId, site.linkedHotspotId);
    });

    const strikeBtn = document.createElement('button');
    strikeBtn.id = 'strategic-plan-strike-btn';
    strikeBtn.type = 'button';
    strikeBtn.textContent = 'Plan Strike Here';
    strikeBtn.className =
      'min-h-[42px] px-2 rounded-xl text-[11px] font-semibold bg-amber-500/20 text-amber-100 border border-amber-400/50 hover:bg-amber-500/30 cursor-pointer';
    strikeBtn.addEventListener('click', () => {
      this.callbacks.onPlanStrike(site.linkedTargetId, site.linkedHotspotId);
    });

    actions.append(defendBtn, strikeBtn);
    this.siteCardEl.replaceChildren(top, sysWrap, note, actions);
  }

  destroy(): void {
    window.removeEventListener('resize', this.handleResize);
  }
}
