import {
  DEFENDED_TARGET_CATALOG,
  DEFENDED_TARGET_MAP,
  findNearestOpposingOrigin,
  TARGET_SECTOR_LABELS,
  TARGET_SECTOR_ORDER,
} from '../data';
import {
  hasNearbyGroundSam,
  QUICK_DEFENSE_RADIUS_KM,
  type ScenarioState,
} from '../state/store';
import type {
  DefendedTarget,
  FailureReasonKey,
  FiringDoctrine,
  MonteCarloConfig,
  MonteCarloResult,
  MonteCarloTrialCount,
  RaidArrivalMode,
  TargetCategory,
} from '../types';

export interface SimPanelCallbacks {
  readonly onSelectDefendedTarget: (targetId: string | null) => void;
  readonly onAutoPlotRoute: (target: DefendedTarget) => void;
  readonly onQuickDeployDefense: (target: DefendedTarget) => void;
  readonly onUpdateSimConfig: (patch: Partial<MonteCarloConfig>) => void;
  readonly onRandomizeSeed: () => void;
  readonly onRunSimulation: () => void;
}

const TRIAL_OPTIONS: readonly MonteCarloTrialCount[] = [100, 250, 500, 1000];

const DOCTRINE_OPTIONS: readonly {
  readonly id: FiringDoctrine;
  readonly label: string;
  readonly caption: string;
}[] = [
  { id: '1_shot', label: '1-Shot', caption: 'Single interceptor per lock window' },
  {
    id: 'shoot_look_shoot',
    label: 'SLS',
    caption: 'Shoot-Look-Shoot (2nd round if miss & window allows)',
  },
  {
    id: 'shoot_shoot_look',
    label: 'SSL',
    caption: '2-round salvo (higher Pk, 2× ammo burn; 1-round fallback)',
  },
];

const CATEGORY_LABELS: Readonly<Record<TargetCategory, string>> = {
  airbase: 'AIRBASE',
  command_c2: 'COMMAND C2',
  naval_base: 'NAVAL BASE',
  chokepoint: 'CHOKEPOINT',
  energy_hydro: 'ENERGY / HYDRO',
};

const FAILURE_META: readonly {
  readonly key: FailureReasonKey;
  readonly label: string;
  readonly barClass: string;
}[] = [
  { key: 'terrain_remask', label: 'Terrain Re-Masking', barClass: 'bg-sky-400' },
  { key: 'low_pk_miss', label: 'Low Pk / Missed', barClass: 'bg-amber-400' },
  { key: 'channel_saturation', label: 'Channel Saturation', barClass: 'bg-rose-400' },
  { key: 'magazine_exhausted', label: 'Magazine Exhausted', barClass: 'bg-red-500' },
  { key: 'inside_keepout', label: 'Inside Keep-Out Ring', barClass: 'bg-orange-400' },
];

function formatUsdK(usdK: number): string {
  if (usdK >= 1000) {
    return `$${(usdK / 1000).toFixed(1)}M`;
  }
  return `$${Math.round(usdK).toLocaleString()}k`;
}

/**
 * Dedicated Milestone 7 Operations Research / Monte Carlo panel mounted inside
 * both the desktop drawer and mobile bottom sheet.
 */
export class SimPanel {
  private readonly scope: 'desktop' | 'mobile';
  private readonly callbacks: SimPanelCallbacks;
  private latestState: ScenarioState | null = null;

  constructor(scope: 'desktop' | 'mobile', callbacks: SimPanelCallbacks) {
    this.scope = scope;
    this.callbacks = callbacks;
  }

  render(
    container: HTMLElement,
    headerEl: HTMLElement | null,
    state: ScenarioState,
  ): void {
    this.latestState = state;
    const prevScrollTop = container.scrollTop;

    const frag = document.createDocumentFragment();
    if (headerEl) {
      frag.append(headerEl);
    }

    const wrap = document.createElement('section');
    wrap.className = 'space-y-3';

    wrap.append(
      this.buildTargetCatalogCard(state),
      this.buildParametersCard(state),
      this.buildResultsCard(state),
    );

    frag.append(wrap);
    container.replaceChildren(frag);
    container.scrollTop = prevScrollTop;
  }

  private buildTargetCatalogCard(state: ScenarioState): HTMLElement {
    const card = document.createElement('div');
    card.className = 'rounded-xl bg-slate-900/75 border border-slate-700/50 p-3 space-y-2.5';

    const header = document.createElement('div');
    header.className = 'flex items-center justify-between gap-2';
    const label = document.createElement('label');
    label.htmlFor = `${this.scope}-sim-target-select`;
    label.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-amber-300';
    label.textContent = 'Defended Target Catalog';
    const countTag = document.createElement('span');
    countTag.className = 'font-mono-tabular text-[10px] text-slate-400';
    countTag.textContent = `${DEFENDED_TARGET_CATALOG.length} SITES`;
    header.append(label, countTag);

    const select = document.createElement('select');
    select.id = `${this.scope}-sim-target-select`;
    select.className =
      'w-full min-h-[40px] rounded-lg bg-[#0b0f14] border border-slate-600/50 px-2.5 text-xs text-slate-100 focus:outline-none focus:border-amber-400/70 cursor-pointer';

    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = '— None (Evaluate Active Route Only) —';
    noneOpt.className = 'bg-[#0f141b] text-slate-300';
    select.append(noneOpt);

    for (const sector of TARGET_SECTOR_ORDER) {
      const group = document.createElement('optgroup');
      group.label = TARGET_SECTOR_LABELS[sector];
      group.className = 'bg-[#0f141b] text-slate-300';
      for (const item of DEFENDED_TARGET_CATALOG) {
        if (item.sector !== sector) continue;
        const opt = document.createElement('option');
        opt.value = item.id;
        opt.textContent = `${item.name} (${item.keepOutRadiusKm} km)`;
        opt.className = 'bg-[#0f141b] text-slate-100';
        group.append(opt);
      }
      select.append(group);
    }

    select.value = state.defendedTargetId ?? '';
    select.addEventListener('change', () => {
      const val = select.value;
      this.callbacks.onSelectDefendedTarget(val.length > 0 ? val : null);
    });

    card.append(header, select);

    const selected: DefendedTarget | null = state.defendedTargetId
      ? (DEFENDED_TARGET_MAP[state.defendedTargetId] ?? null)
      : null;

    if (selected) {
      const metaRow = document.createElement('div');
      metaRow.className = 'flex flex-wrap items-center gap-1.5 text-[10px] font-mono-tabular';

      const catPill = document.createElement('span');
      catPill.className =
        'px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-200 font-semibold';
      catPill.textContent = CATEGORY_LABELS[selected.category];

      const hardPill = document.createElement('span');
      hardPill.className =
        'px-1.5 py-0.5 rounded bg-slate-800 border border-slate-600/50 text-slate-300 uppercase';
      hardPill.textContent = selected.hardening;

      const killPill = document.createElement('span');
      killPill.className =
        'px-1.5 py-0.5 rounded bg-slate-800 border border-slate-600/50 text-cyan-300';
      killPill.textContent = `Mission-Kill ≥ ${selected.leakersToNeutralize} leaker${selected.leakersToNeutralize === 1 ? '' : 's'}`;

      metaRow.append(catPill, hardPill, killPill);

      const notes = document.createElement('p');
      notes.className = 'text-[11px] leading-snug text-slate-400';
      notes.textContent = selected.notes;

      const actionsRow = document.createElement('div');
      actionsRow.className = 'grid grid-cols-2 gap-1.5';

      const keepOutBtn = document.createElement('button');
      keepOutBtn.id = `${this.scope}-sim-keepout-toggle`;
      keepOutBtn.type = 'button';
      keepOutBtn.setAttribute('aria-pressed', state.simConfig.enforceKeepOut ? 'true' : 'false');
      keepOutBtn.textContent = state.simConfig.enforceKeepOut
        ? `Keep-Out ${selected.keepOutRadiusKm}km: ON`
        : 'Keep-Out Ring: OFF';
      keepOutBtn.className = state.simConfig.enforceKeepOut
        ? 'min-h-[40px] px-2 rounded-lg text-[11px] font-semibold bg-amber-500/18 text-amber-200 border border-amber-500/45 cursor-pointer transition-colors'
        : 'min-h-[40px] px-2 rounded-lg text-[11px] font-medium bg-slate-800/80 text-slate-400 border border-slate-700/50 hover:text-slate-200 cursor-pointer transition-colors';
      keepOutBtn.addEventListener('click', () => {
        const current = this.latestState?.simConfig.enforceKeepOut ?? true;
        this.callbacks.onUpdateSimConfig({ enforceKeepOut: !current });
      });

      const nearestOrigin = findNearestOpposingOrigin(selected);
      const autoPlotBtn = document.createElement('button');
      autoPlotBtn.id = `${this.scope}-sim-autoplot-btn`;
      autoPlotBtn.type = 'button';
      autoPlotBtn.title = `Generate attack corridor from ${nearestOrigin.name} to ${selected.name}`;
      autoPlotBtn.textContent = `Plot from ${nearestOrigin.name.replace(/^(PAF|PLAAF)\s+/, '')}`;
      autoPlotBtn.className =
        'min-h-[40px] px-2 rounded-lg text-[11px] font-semibold bg-cyan-500/15 text-cyan-200 border border-cyan-500/40 hover:bg-cyan-500/25 cursor-pointer truncate transition-colors';
      autoPlotBtn.addEventListener('click', () => {
        this.callbacks.onAutoPlotRoute(selected);
      });

      actionsRow.append(keepOutBtn, autoPlotBtn);
      card.append(metaRow, notes, actionsRow);

      // Quick-Deploy Defense guardrail when no enabled ground SAM is within 350 km.
      if (!hasNearbyGroundSam(state.radars, selected.position, QUICK_DEFENSE_RADIUS_KM)) {
        const quickBox = document.createElement('div');
        quickBox.id = `${this.scope}-sim-quickdeploy-banner`;
        quickBox.className =
          'rounded-lg bg-amber-500/12 border border-amber-500/45 p-2.5 space-y-2';

        const warnText = document.createElement('p');
        warnText.className = 'text-[11px] leading-snug text-amber-200';
        warnText.textContent = `No enabled ground SAM within ${QUICK_DEFENSE_RADIUS_KM} km of ${selected.name}. Deploy a layered defense to simulate.`;

        const deployBtn = document.createElement('button');
        deployBtn.id = `${this.scope}-sim-quickdeploy-btn`;
        deployBtn.type = 'button';
        deployBtn.textContent = 'Quick-Deploy Defense (S-400 + Akash-NG)';
        deployBtn.className =
          'w-full min-h-[40px] rounded-lg text-[11px] font-semibold bg-amber-500/22 text-amber-100 border border-amber-400/55 hover:bg-amber-500/32 cursor-pointer transition-colors';
        deployBtn.addEventListener('click', () => {
          this.callbacks.onQuickDeployDefense(selected);
        });

        quickBox.append(warnText, deployBtn);
        card.append(quickBox);
      }
    }

    return card;
  }

  private buildParametersCard(state: ScenarioState): HTMLElement {
    const cfg = state.simConfig;
    const card = document.createElement('div');
    card.className = 'rounded-xl bg-slate-900/75 border border-slate-700/50 p-3 space-y-3';

    // Trial Count row
    const trialBlock = document.createElement('div');
    trialBlock.className = 'space-y-1.5';
    const trialLabel = document.createElement('div');
    trialLabel.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400';
    trialLabel.textContent = 'Monte Carlo Trials';
    const trialGrid = document.createElement('div');
    trialGrid.className = 'grid grid-cols-4 gap-1';

    for (const count of TRIAL_OPTIONS) {
      const btn = document.createElement('button');
      btn.id = `${this.scope}-sim-trials-${count}`;
      btn.type = 'button';
      const active = cfg.trials === count;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.textContent = count.toLocaleString();
      btn.className = active
        ? 'min-h-[38px] rounded-lg font-mono-tabular text-xs font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-500/45 cursor-pointer'
        : 'min-h-[38px] rounded-lg font-mono-tabular text-xs text-slate-300 bg-slate-800/75 border border-slate-700/50 hover:text-white cursor-pointer';
      btn.addEventListener('click', () => {
        this.callbacks.onUpdateSimConfig({ trials: count });
      });
      trialGrid.append(btn);
    }
    trialBlock.append(trialLabel, trialGrid);

    // Firing Doctrine (WRA) row
    const docBlock = document.createElement('div');
    docBlock.className = 'space-y-1.5';
    const docLabel = document.createElement('div');
    docLabel.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400';
    docLabel.textContent = 'Firing Doctrine (WRA)';
    const docGrid = document.createElement('div');
    docGrid.className = 'grid grid-cols-3 gap-1';

    let activeCaption = '';
    for (const opt of DOCTRINE_OPTIONS) {
      const btn = document.createElement('button');
      btn.id = `${this.scope}-sim-doc-${opt.id}`;
      btn.type = 'button';
      const active = cfg.doctrine === opt.id;
      if (active) activeCaption = opt.caption;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.textContent = opt.label;
      btn.className = active
        ? 'min-h-[40px] rounded-lg text-xs font-semibold bg-cyan-500/20 text-cyan-200 border border-cyan-500/45 cursor-pointer'
        : 'min-h-[40px] rounded-lg text-xs font-medium text-slate-300 bg-slate-800/75 border border-slate-700/50 hover:text-white cursor-pointer';
      btn.addEventListener('click', () => {
        this.callbacks.onUpdateSimConfig({ doctrine: opt.id });
      });
      docGrid.append(btn);
    }

    const docCaptionEl = document.createElement('div');
    docCaptionEl.className = 'text-[10px] text-slate-400 leading-snug';
    docCaptionEl.textContent = activeCaption;
    docBlock.append(docLabel, docGrid, docCaptionEl);

    // Raid Size slider (1..24) + Decoys slider (0..12)
    const raidBlock = document.createElement('div');
    raidBlock.className = 'grid grid-cols-2 gap-2.5';

    const makeRangeControl = (
      id: string,
      title: string,
      value: number,
      min: number,
      max: number,
      unit: string,
      onChange: (val: number) => void,
    ): HTMLElement => {
      const box = document.createElement('div');
      box.className = 'space-y-1';
      const top = document.createElement('div');
      top.className = 'flex items-baseline justify-between';
      const lbl = document.createElement('label');
      lbl.htmlFor = id;
      lbl.className = 'text-[10px] font-semibold uppercase tracking-wider text-slate-400';
      lbl.textContent = title;
      const valEl = document.createElement('span');
      valEl.id = `${id}-val`;
      valEl.className = 'font-mono-tabular text-xs font-semibold text-emerald-300';
      valEl.textContent = `${value}${unit}`;
      top.append(lbl, valEl);

      const input = document.createElement('input');
      input.id = id;
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = '1';
      input.value = String(value);
      input.className = 'tactical-slider';
      input.addEventListener('input', () => {
        const nextVal = Number(input.value);
        valEl.textContent = `${nextVal}${unit}`;
        onChange(nextVal);
      });
      box.append(top, input);
      return box;
    };

    raidBlock.append(
      makeRangeControl(
        `${this.scope}-sim-raid-slider`,
        'Raid Size',
        cfg.raidSize,
        1,
        24,
        '',
        (v) => this.callbacks.onUpdateSimConfig({ raidSize: v }),
      ),
      makeRangeControl(
        `${this.scope}-sim-decoy-slider`,
        'Decoys',
        cfg.decoyCount,
        0,
        12,
        '',
        (v) => this.callbacks.onUpdateSimConfig({ decoyCount: v }),
      ),
    );

    // Arrival Spacing toggle + Seed input
    const arrivalRow = document.createElement('div');
    arrivalRow.className = 'grid grid-cols-2 gap-1.5';
    const arrivalOptions: readonly { readonly id: RaidArrivalMode; readonly label: string }[] = [
      { id: 'simultaneous_salvo', label: 'Simultaneous Salvo' },
      { id: 'staggered', label: `Staggered (${cfg.staggerIntervalSec}s)` },
    ];
    for (const opt of arrivalOptions) {
      const btn = document.createElement('button');
      btn.id = `${this.scope}-sim-arrival-${opt.id}`;
      btn.type = 'button';
      const active = cfg.arrivalMode === opt.id;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.textContent = opt.label;
      btn.className = active
        ? 'min-h-[38px] px-2 rounded-lg text-[11px] font-semibold bg-emerald-500/18 text-emerald-200 border border-emerald-500/45 cursor-pointer'
        : 'min-h-[38px] px-2 rounded-lg text-[11px] font-medium text-slate-400 bg-slate-800/75 border border-slate-700/50 hover:text-slate-200 cursor-pointer';
      btn.addEventListener('click', () => {
        this.callbacks.onUpdateSimConfig({ arrivalMode: opt.id });
      });
      arrivalRow.append(btn);
    }

    const seedRow = document.createElement('div');
    seedRow.className = 'flex items-center gap-1.5';
    const seedLabel = document.createElement('label');
    seedLabel.htmlFor = `${this.scope}-sim-seed-input`;
    seedLabel.className = 'text-[10px] font-semibold uppercase tracking-wider text-slate-400 shrink-0';
    seedLabel.textContent = 'Seed';

    const seedInput = document.createElement('input');
    seedInput.id = `${this.scope}-sim-seed-input`;
    seedInput.type = 'number';
    seedInput.min = '0';
    seedInput.max = '4294967295';
    seedInput.value = String(cfg.seed);
    seedInput.className =
      'flex-1 min-w-0 min-h-[38px] rounded-lg bg-[#0b0f14] border border-slate-600/50 px-2.5 font-mono-tabular text-xs text-slate-100 focus:outline-none focus:border-emerald-400/70';
    seedInput.addEventListener('change', () => {
      const parsed = Number(seedInput.value);
      if (Number.isFinite(parsed)) {
        this.callbacks.onUpdateSimConfig({ seed: Math.abs(Math.floor(parsed)) >>> 0 });
      }
    });

    const randBtn = document.createElement('button');
    randBtn.id = `${this.scope}-sim-seed-rand-btn`;
    randBtn.type = 'button';
    randBtn.textContent = 'Randomize';
    randBtn.className =
      'min-h-[38px] px-2.5 rounded-lg text-[11px] font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-600/50 cursor-pointer shrink-0 transition-colors';
    randBtn.addEventListener('click', () => {
      this.callbacks.onRandomizeSeed();
    });

    seedRow.append(seedLabel, seedInput, randBtn);

    // Run Simulation primary CTA
    const hasRoute = state.waypoints.length >= 2;
    const runBtn = document.createElement('button');
    runBtn.id = `${this.scope}-sim-run-btn`;
    runBtn.type = 'button';
    runBtn.disabled = state.simRunning || !hasRoute;
    runBtn.textContent = state.simRunning
      ? (state.simProgressText ?? 'Simulating…')
      : !hasRoute
        ? 'Plot or Auto-Plot a Route First'
        : `Run ${cfg.trials.toLocaleString()} Trials (${cfg.raidSize}w${cfg.decoyCount > 0 ? ` + ${cfg.decoyCount}d` : ''})`;
    runBtn.className =
      'w-full min-h-[44px] rounded-xl text-xs font-semibold tracking-wide bg-emerald-500/22 text-emerald-100 border border-emerald-400/55 hover:bg-emerald-500/32 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors shadow-lg shadow-emerald-950/30';
    runBtn.addEventListener('click', () => {
      this.callbacks.onRunSimulation();
    });

    card.append(trialBlock, docBlock, raidBlock, arrivalRow, seedRow, runBtn);
    return card;
  }

  private buildResultsCard(state: ScenarioState): HTMLElement {
    const wrap = document.createElement('div');
    wrap.id = `${this.scope}-sim-results`;
    wrap.className = 'rounded-xl bg-slate-900/80 border border-slate-700/50 p-3 space-y-3';

    const res: MonteCarloResult | null = state.simResult;
    if (!res) {
      const empty = document.createElement('div');
      empty.className = 'text-xs text-slate-400 leading-relaxed py-2 text-center';
      empty.textContent =
        'Tap Run Trials to execute seeded Monte Carlo engagements across terrain-masked lock windows, SAM channels, and magazines.';
      wrap.append(empty);
      return wrap;
    }

    // Header badge
    const top = document.createElement('div');
    top.className = 'flex items-center justify-between gap-2';
    const title = document.createElement('span');
    title.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-300';
    title.textContent = `Simulation Results (${res.computeTimeMs}ms)`;
    const seedBadge = document.createElement('span');
    seedBadge.className = 'font-mono-tabular text-[10px] text-slate-400';
    seedBadge.textContent = `SEED ${res.seed}`;
    top.append(title, seedBadge);

    // Headline Penetration Banner
    const penTone =
      res.penetrationRatePct >= 50
        ? 'bg-red-500/14 border-red-500/50 text-red-200'
        : res.penetrationRatePct >= 15
          ? 'bg-amber-500/14 border-amber-500/50 text-amber-200'
          : 'bg-emerald-500/14 border-emerald-500/45 text-emerald-200';

    const headline = document.createElement('div');
    headline.id = `${this.scope}-sim-penetration-banner`;
    headline.className = `rounded-xl border p-2.5 space-y-0.5 ${penTone}`;

    const penMain = document.createElement('div');
    penMain.className = 'font-mono-tabular text-sm font-bold leading-snug';
    penMain.textContent = `${res.trialsWithLeaker} / ${res.trials} trials NOT intercepted (${res.penetrationRatePct.toFixed(1)}%)`;

    const penCi = document.createElement('div');
    penCi.className = 'font-mono-tabular text-[10px] opacity-85';
    penCi.textContent =
      `95% Wilson CI: ${res.penetrationCi95.lowerPct.toFixed(1)}%–${res.penetrationCi95.upperPct.toFixed(1)}% · Weapon leaker rate: ${res.weaponLeakerRatePct.toFixed(1)}%`;

    headline.append(penMain, penCi);

    // KPI grid
    const kpiGrid = document.createElement('div');
    kpiGrid.className = 'grid grid-cols-2 gap-1.5';

    const mkKpi = (label: string, val: string, sub: string, valColor = 'text-slate-100'): HTMLElement => {
      const box = document.createElement('div');
      box.className = 'rounded-lg bg-black/30 border border-slate-700/40 p-2';
      const l = document.createElement('div');
      l.className = 'text-[9px] font-semibold uppercase tracking-wider text-slate-400';
      l.textContent = label;
      const v = document.createElement('div');
      v.className = `font-mono-tabular text-xs font-bold mt-0.5 ${valColor}`;
      v.textContent = val;
      const s = document.createElement('div');
      s.className = 'font-mono-tabular text-[10px] text-slate-400 mt-0.5 truncate';
      s.textContent = sub;
      box.append(l, v, s);
      return box;
    };

    const mkColor =
      res.missionKillRatePct >= 40
        ? 'text-red-300'
        : res.missionKillRatePct >= 10
          ? 'text-amber-300'
          : 'text-emerald-300';

    kpiGrid.append(
      mkKpi(
        'MISSION-KILL RISK',
        `${res.missionKillRatePct.toFixed(1)}%`,
        `≥${res.missionKillThreshold} leaker${res.missionKillThreshold === 1 ? '' : 's'} · CI ${res.missionKillCi95.lowerPct.toFixed(0)}–${res.missionKillCi95.upperPct.toFixed(0)}%`,
        mkColor,
      ),
      mkKpi(
        'AVG INTERCEPTORS',
        `${res.meanInterceptorsFired.toFixed(1)} rds`,
        `Avg ${res.meanLeakersPerTrial.toFixed(2)} leakers/trial`,
        'text-cyan-300',
      ),
    );

    if (res.raidSize > 1 || res.decoyCount > 0) {
      const ratioStr =
        res.costExchangeRatio !== null ? `${res.costExchangeRatio.toFixed(2)} : 1` : '—';
      kpiGrid.append(
        mkKpi(
          'COST-EXCHANGE (DEF:OFF)',
          ratioStr,
          `${formatUsdK(res.meanDefenseCostUsdK)} def / ${formatUsdK(res.meanOffenseCostUsdK)} off`,
          res.costExchangeRatio !== null && res.costExchangeRatio > 2
            ? 'text-amber-300'
            : 'text-emerald-300',
        ),
        mkKpi(
          'TOTAL REAL KILLS',
          `${res.totalKills.toLocaleString()} / ${res.totalRealWeapons.toLocaleString()}`,
          `${res.raidSize}w${res.decoyCount > 0 ? ` + ${res.decoyCount}d` : ''} × ${res.trials}`,
          'text-slate-100',
        ),
      );
    }

    wrap.append(top, headline, kpiGrid);

    // Kills by Battery Layer bars
    if (res.killsByBattery.length > 0) {
      const layerSec = document.createElement('div');
      layerSec.className = 'space-y-1.5 pt-1 border-t panel-divider';
      const lTitle = document.createElement('div');
      lTitle.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400';
      lTitle.textContent = 'Kills by Battery Layer';
      layerSec.append(lTitle);

      for (const b of res.killsByBattery) {
        const row = document.createElement('div');
        row.className = 'space-y-0.5';

        const textRow = document.createElement('div');
        textRow.className = 'flex items-center justify-between gap-2 text-[11px]';
        const nameEl = document.createElement('span');
        nameEl.className = 'text-slate-200 truncate font-medium';
        nameEl.textContent = b.label;
        const valEl = document.createElement('span');
        valEl.className = 'font-mono-tabular text-[10px] text-emerald-300 shrink-0';
        valEl.textContent = `${b.killSharePct.toFixed(1)}% (${b.kills}) · ${b.meanInterceptorsFired.toFixed(1)} rds`;
        textRow.append(nameEl, valEl);

        const track = document.createElement('div');
        track.className = 'h-1.5 w-full rounded-full bg-slate-800 overflow-hidden';
        const fill = document.createElement('div');
        fill.className = 'h-full rounded-full bg-emerald-400';
        fill.style.width = `${Math.max(0, Math.min(100, b.killSharePct))}%`;
        track.append(fill);

        row.append(textRow, track);
        layerSec.append(row);
      }
      wrap.append(layerSec);
    }

    // Failure Reason Breakdown bars
    const failSec = document.createElement('div');
    failSec.className = 'space-y-1.5 pt-1 border-t panel-divider';
    const fTitle = document.createElement('div');
    fTitle.className = 'flex items-center justify-between text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400';
    fTitle.innerHTML =
      `<span>Failure Reason Breakdown</span><span class="font-mono-tabular text-slate-500">${res.totalFailedRealWeapons.toLocaleString()} LEAKERS</span>`;
    failSec.append(fTitle);

    if (res.totalFailedRealWeapons === 0) {
      const zeroMsg = document.createElement('div');
      zeroMsg.className = 'text-[11px] text-emerald-300 font-mono-tabular';
      zeroMsg.textContent = '0 leakers across all trials — 100% defended.';
      failSec.append(zeroMsg);
    } else {
      for (const item of FAILURE_META) {
        const pct = res.failureBreakdown[item.key];
        const row = document.createElement('div');
        row.className = 'space-y-0.5';

        const textRow = document.createElement('div');
        textRow.className = 'flex items-center justify-between gap-2 text-[11px]';
        const nameEl = document.createElement('span');
        nameEl.className = pct > 0 ? 'text-slate-200' : 'text-slate-500';
        nameEl.textContent = item.label;
        const valEl = document.createElement('span');
        valEl.className =
          pct > 0
            ? 'font-mono-tabular text-[10px] text-slate-200 font-semibold'
            : 'font-mono-tabular text-[10px] text-slate-500';
        valEl.textContent = `${pct.toFixed(1)}%`;
        textRow.append(nameEl, valEl);

        const track = document.createElement('div');
        track.className = 'h-1.5 w-full rounded-full bg-slate-800 overflow-hidden';
        const fill = document.createElement('div');
        fill.className = `h-full rounded-full ${item.barClass}`;
        fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
        track.append(fill);

        row.append(textRow, track);
        failSec.append(row);
      }
    }

    wrap.append(failSec);
    return wrap;
  }
}
