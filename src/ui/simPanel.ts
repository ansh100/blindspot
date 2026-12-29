import {
  DEFENDED_TARGET_CATALOG,
  DEFENDED_TARGET_MAP,
  DEFENSE_TEMPLATES,
  findNearestOpposingOrigin,
  findOpposingOriginsForTarget,
  getDefaultDefenseTemplateForFaction,
  getDefenseTemplatesForFaction,
  RADAR_PRESETS,
  TARGET_SECTOR_LABELS,
  TARGET_SECTOR_ORDER,
  THREAT_PRESETS,
} from '../data';
import {
  computeAbComparisonDelta,
  FACTION_META,
  getOptimizerPresetsForFaction,
  resolveEffectiveKeepOutKm,
  resolveKeepOutMode,
} from '../physics';
import {
  getActiveDefenderFaction,
  hasNearbyGroundSam,
  QUICK_DEFENSE_RADIUS_KM,
  type ScenarioState,
} from '../state/store';
import type {
  BearingVulnerability,
  DefendedTarget,
  DefenseTemplateId,
  EmconMode,
  FailureReasonKey,
  FiringDoctrine,
  KeepOutMode,
  MonteCarloConfig,
  MonteCarloResult,
  MonteCarloTrialCount,
  OptimizedSiteCandidate,
  RadarPresetId,
  RaidArrivalMode,
  SensitivitySweepAxis,
  TargetCategory,
} from '../types';
import type { HelpTopicId } from '../data';
import { createHelpButton } from './helpPopover';
import { buildSensitivitySweepChart } from './sweepChart';
import { buildVulnerabilityRoseSvg } from './vulnerabilityRose';

export type OriginPlotChoice =
  | { readonly kind: 'nearest_opposing' }
  | { readonly kind: 'worst_blind' }
  | { readonly kind: 'specific_base'; readonly baseId: string };

export interface SimPanelCallbacks {
  readonly onSelectDefendedTarget: (targetId: string | null) => void;
  readonly onPlotOriginChoice: (target: DefendedTarget, choice: OriginPlotChoice) => void;
  readonly onQuickDeployDefense: (target: DefendedTarget, templateId: DefenseTemplateId) => void;
  readonly onSelectDefenseTemplate: (templateId: DefenseTemplateId) => void;
  readonly onToggleNetworkedIaccs: () => void;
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
}

const TRIAL_OPTIONS: readonly MonteCarloTrialCount[] = [100, 250, 500, 1000];
const ROSE_CORRIDOR_OPTIONS: readonly number[] = [120, 160, 250];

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
 * Dedicated V2 Operations Research panel mounted inside both the desktop drawer and mobile
 * bottom sheet: Defended Target Catalog, Layered Defense Templates, IACCS Engage-on-Remote,
 * 360° Threat-Axis Vulnerability Rose, Terrain Gap-Filler Optimizer, and Monte Carlo Engine.
 */
export class SimPanel {
  private readonly scope: 'desktop' | 'mobile';
  private readonly callbacks: SimPanelCallbacks;
  private latestState: ScenarioState | null = null;
  private selectedOriginValue = 'nearest_opposing';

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
    const activeEl = document.activeElement;
    const activeId =
      activeEl instanceof HTMLElement && activeEl.id && container.contains(activeEl)
        ? activeEl.id
        : null;

    const frag = document.createDocumentFragment();
    if (headerEl) {
      frag.append(headerEl);
    }

    const wrap = document.createElement('section');
    wrap.className = 'space-y-3';

    wrap.append(
      this.buildTargetCatalogCard(state),
      this.buildIaccsCard(state),
      this.buildVulnerabilityRoseCard(state),
      this.buildOptimizerCard(state),
      this.buildParametersCard(state),
      this.buildResultsCard(state),
      this.buildSensitivitySweepCard(state),
      this.buildExportDataCard(state),
    );

    frag.append(wrap);
    container.replaceChildren(frag);
    container.scrollTop = prevScrollTop;

    if (activeId) {
      const nextActive = document.getElementById(activeId);
      if (nextActive instanceof HTMLElement && container.contains(nextActive)) {
        nextActive.focus({ preventScroll: true });
      }
    }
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

      const factionMeta = FACTION_META[selected.defenderFaction];
      const factionPill = document.createElement('span');
      factionPill.className = `px-1.5 py-0.5 rounded border font-semibold ${factionMeta.badgeClass}`;
      factionPill.textContent = factionMeta.iadsLabel;

      const killPill = document.createElement('span');
      killPill.className =
        'px-1.5 py-0.5 rounded bg-slate-800 border border-slate-600/50 text-cyan-300';
      killPill.textContent = `Mission-Kill ≥ ${selected.leakersToNeutralize} leaker${selected.leakersToNeutralize === 1 ? '' : 's'}`;

      metaRow.append(factionPill, catPill, hardPill, killPill);

      const notes = document.createElement('p');
      notes.className = 'text-[11px] leading-snug text-slate-400';
      notes.textContent = selected.notes;

      // Threat-Aware Keep-Out Mode cycler: threat_aware -> strict_standoff -> off
      const activeThreat = THREAT_PRESETS[state.threatId];
      const activeMode = resolveKeepOutMode(
        state.simConfig.keepOutMode,
        state.simConfig.enforceKeepOut,
      );
      const effectiveKm = resolveEffectiveKeepOutKm(selected, activeThreat, activeMode);

      const keepOutRow = document.createElement('div');
      keepOutRow.className = 'flex items-center gap-1.5';
      const keepOutBtn = document.createElement('button');
      keepOutBtn.id = `${this.scope}-sim-keepout-toggle`;
      keepOutBtn.type = 'button';
      keepOutBtn.setAttribute('aria-pressed', activeMode !== 'off' ? 'true' : 'false');
      keepOutBtn.dataset['keepoutMode'] = activeMode;

      if (activeMode === 'threat_aware') {
        const suffix = activeThreat.isExpendable
          ? `${effectiveKm} km Terminal`
          : `${effectiveKm} km Standoff`;
        keepOutBtn.textContent = `Keep-Out: THREAT-AWARE (${suffix})`;
        keepOutBtn.className =
          'flex-1 min-w-0 min-h-[38px] px-2.5 rounded-lg text-[11px] font-semibold bg-amber-500/16 text-amber-200 border border-amber-500/45 hover:bg-amber-500/24 cursor-pointer transition-colors truncate';
      } else if (activeMode === 'strict_standoff') {
        keepOutBtn.textContent = `Keep-Out: STRICT STANDOFF (${effectiveKm} km All)`;
        keepOutBtn.className =
          'flex-1 min-w-0 min-h-[38px] px-2.5 rounded-lg text-[11px] font-semibold bg-orange-500/20 text-orange-200 border border-orange-500/55 hover:bg-orange-500/28 cursor-pointer transition-colors truncate';
      } else {
        keepOutBtn.textContent = `Keep-Out: OFF (${selected.keepOutRadiusKm} km Ignored)`;
        keepOutBtn.className =
          'flex-1 min-w-0 min-h-[38px] px-2.5 rounded-lg text-[11px] font-medium bg-slate-800/80 text-slate-400 border border-slate-700/50 hover:text-slate-200 cursor-pointer transition-colors truncate';
      }

      keepOutBtn.addEventListener('click', () => {
        const curMode = resolveKeepOutMode(
          this.latestState?.simConfig.keepOutMode,
          this.latestState?.simConfig.enforceKeepOut,
        );
        const nextMode: KeepOutMode =
          curMode === 'threat_aware'
            ? 'strict_standoff'
            : curMode === 'strict_standoff'
              ? 'off'
              : 'threat_aware';
        this.callbacks.onUpdateSimConfig({
          keepOutMode: nextMode,
          enforceKeepOut: nextMode !== 'off',
        });
      });
      keepOutRow.append(keepOutBtn, createHelpButton('keepout_ring', this.scope));

      // Origin Selector dropdown + Plot Route button
      const originRow = document.createElement('div');
      originRow.className = 'flex items-center gap-1.5';

      const nearestOrigin = findNearestOpposingOrigin(selected);
      const theaterOrigins = findOpposingOriginsForTarget(selected);
      const originSelect = document.createElement('select');
      originSelect.id = `${this.scope}-sim-origin-select`;
      originSelect.setAttribute('aria-label', 'Attack route origin');
      originSelect.className =
        'flex-1 min-w-0 min-h-[40px] rounded-lg bg-[#0b0f14] border border-slate-600/50 px-2 text-[11px] text-slate-100 focus:outline-none focus:border-cyan-400/70 cursor-pointer';

      const optNearest = document.createElement('option');
      optNearest.value = 'nearest_opposing';
      optNearest.textContent = `Nearest: ${nearestOrigin.name}`;
      optNearest.className = 'bg-[#0f141b]';
      originSelect.append(optNearest);

      const optWorst = document.createElement('option');
      optWorst.value = 'worst_blind';
      optWorst.textContent = state.roseResult
        ? `Worst Blind Corridor (${String(state.roseResult.worstBearingDeg).padStart(3, '0')}°)`
        : 'Worst Blind Corridor (Scan 360° first)';
      optWorst.className = 'bg-[#0f141b]';
      originSelect.append(optWorst);

      const opposingGroup = document.createElement('optgroup');
      opposingGroup.label = 'Opposing Theater Launch Bases';
      opposingGroup.className = 'bg-[#0f141b] text-slate-300';
      const listedIds = new Set<string>();
      for (const base of theaterOrigins) {
        if (base.id === selected.id) continue;
        listedIds.add(base.id);
        const opt = document.createElement('option');
        opt.value = `base:${base.id}`;
        opt.textContent = base.name;
        opt.className = 'bg-[#0f141b] text-slate-100';
        opposingGroup.append(opt);
      }
      if (opposingGroup.children.length > 0) {
        originSelect.append(opposingGroup);
      }

      const otherRegionalGroup = document.createElement('optgroup');
      otherRegionalGroup.label = 'Other Regional Bases';
      otherRegionalGroup.className = 'bg-[#0f141b] text-slate-300';
      for (const base of DEFENDED_TARGET_CATALOG) {
        if (base.id === selected.id || listedIds.has(base.id)) continue;
        if (
          base.sector !== 'regional_launch' &&
          base.sector !== 'pakistan_targets' &&
          base.sector !== 'china_tibet_targets'
        ) {
          continue;
        }
        const opt = document.createElement('option');
        opt.value = `base:${base.id}`;
        opt.textContent = base.name;
        opt.className = 'bg-[#0f141b] text-slate-100';
        otherRegionalGroup.append(opt);
      }
      if (otherRegionalGroup.children.length > 0) {
        originSelect.append(otherRegionalGroup);
      }

      const validOptionValues = new Set<string>(['nearest_opposing', 'worst_blind']);
      for (const base of DEFENDED_TARGET_CATALOG) {
        validOptionValues.add(`base:${base.id}`);
      }
      if (!validOptionValues.has(this.selectedOriginValue)) {
        this.selectedOriginValue = 'nearest_opposing';
      }
      originSelect.value = this.selectedOriginValue;
      originSelect.addEventListener('change', () => {
        this.selectedOriginValue = originSelect.value;
      });

      const autoPlotBtn = document.createElement('button');
      autoPlotBtn.id = `${this.scope}-sim-autoplot-btn`;
      autoPlotBtn.type = 'button';
      autoPlotBtn.textContent = 'Plot Route';
      autoPlotBtn.className =
        'min-h-[40px] px-3 rounded-lg text-[11px] font-semibold bg-cyan-500/18 text-cyan-200 border border-cyan-500/45 hover:bg-cyan-500/28 cursor-pointer shrink-0 transition-colors';
      autoPlotBtn.addEventListener('click', () => {
        const val = originSelect.value;
        const choice: OriginPlotChoice =
          val === 'worst_blind'
            ? { kind: 'worst_blind' }
            : val.startsWith('base:')
              ? { kind: 'specific_base', baseId: val.slice(5) }
              : { kind: 'nearest_opposing' };
        this.callbacks.onPlotOriginChoice(selected, choice);
      });

      originRow.append(originSelect, autoPlotBtn);

      // Defense Template Quick-Deploy block (prominent amber warning when no SAM within 350 km,
      // or compact template deployer anytime)
      const hasSam = hasNearbyGroundSam(state.radars, selected.position, QUICK_DEFENSE_RADIUS_KM);
      const deployBox = document.createElement('div');
      deployBox.id = hasSam
        ? `${this.scope}-sim-template-box`
        : `${this.scope}-sim-quickdeploy-banner`;
      deployBox.className = hasSam
        ? 'rounded-lg bg-black/25 border border-slate-700/45 p-2 space-y-1.5'
        : 'rounded-lg bg-amber-500/12 border border-amber-500/45 p-2.5 space-y-2';

      const factionTemplates = getDefenseTemplatesForFaction(selected.defenderFaction);
      const activeTemplateId = factionTemplates.some((t) => t.id === state.defenseTemplate)
        ? state.defenseTemplate
        : getDefaultDefenseTemplateForFaction(selected.defenderFaction);
      const activeTemplateSpec = DEFENSE_TEMPLATES[activeTemplateId];

      const deployTitle = document.createElement('div');
      deployTitle.className = hasSam
        ? 'text-[10px] font-semibold uppercase tracking-wider text-slate-400'
        : 'text-[11px] leading-snug text-amber-200';
      deployTitle.textContent = hasSam
        ? `Quick-Deploy ${factionMeta.iadsLabel} Template`
        : `No enabled ground SAM within ${QUICK_DEFENSE_RADIUS_KM} km of ${selected.name}. Deploy ${factionMeta.iadsLabel}:`;

      const tmplRow = document.createElement('div');
      tmplRow.className = factionTemplates.length > 1 ? 'grid grid-cols-2 gap-1' : 'grid grid-cols-1 gap-1';

      for (const tmpl of factionTemplates) {
        const btn = document.createElement('button');
        btn.id = `${this.scope}-sim-tmpl-${tmpl.id}`;
        btn.type = 'button';
        const active = activeTemplateId === tmpl.id;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.textContent = tmpl.shortLabel;
        btn.className = active
          ? 'min-h-[34px] px-1.5 rounded-lg text-[10px] font-semibold bg-emerald-500/18 text-emerald-200 border border-emerald-500/45 cursor-pointer truncate'
          : 'min-h-[34px] px-1.5 rounded-lg text-[10px] font-medium bg-slate-800/80 text-slate-400 border border-slate-700/50 hover:text-slate-200 cursor-pointer truncate';
        btn.addEventListener('click', () => {
          this.callbacks.onSelectDefenseTemplate(tmpl.id);
        });
        tmplRow.append(btn);
      }

      const deployBtn = document.createElement('button');
      deployBtn.id = `${this.scope}-sim-quickdeploy-btn`;
      deployBtn.type = 'button';
      deployBtn.textContent = activeTemplateSpec.buttonLabel;
      deployBtn.className = hasSam
        ? 'w-full min-h-[38px] rounded-lg text-[11px] font-semibold bg-emerald-500/16 text-emerald-200 border border-emerald-500/40 hover:bg-emerald-500/26 cursor-pointer transition-colors'
        : 'w-full min-h-[40px] rounded-lg text-[11px] font-semibold bg-amber-500/22 text-amber-100 border border-amber-400/55 hover:bg-amber-500/32 cursor-pointer transition-colors';
      deployBtn.addEventListener('click', () => {
        const curState = this.latestState;
        const chosen = curState?.defenseTemplate ?? activeTemplateId;
        this.callbacks.onQuickDeployDefense(selected, chosen);
      });

      deployBox.append(deployTitle, tmplRow, deployBtn);
      card.append(metaRow, notes, keepOutRow, originRow, deployBox);
    }

    return card;
  }

  private buildIaccsCard(state: ScenarioState): HTMLElement {
    const card = document.createElement('div');
    card.className = 'rounded-xl bg-slate-900/75 border border-slate-700/50 p-3 space-y-1.5';

    const iaccsRow = document.createElement('div');
    iaccsRow.className = 'flex items-center gap-1.5';
    const btn = document.createElement('button');
    btn.id = `${this.scope}-sim-iaccs-toggle`;
    btn.type = 'button';
    btn.setAttribute('aria-pressed', state.networkedIaccs ? 'true' : 'false');
    btn.className = state.networkedIaccs
      ? 'flex-1 min-w-0 min-h-[42px] px-3 rounded-xl text-xs font-semibold flex items-center justify-between gap-2 bg-cyan-500/20 text-cyan-100 border border-cyan-400/55 cursor-pointer transition-colors'
      : 'flex-1 min-w-0 min-h-[42px] px-3 rounded-xl text-xs font-medium flex items-center justify-between gap-2 bg-slate-800/80 text-slate-300 border border-slate-700/50 hover:text-white cursor-pointer transition-colors';

    const left = document.createElement('span');
    left.className = 'truncate';
    left.textContent = 'Networked IACCS (Engage-on-Remote)';
    const badge = document.createElement('span');
    badge.className = state.networkedIaccs
      ? 'font-mono-tabular text-[10px] font-bold px-2 py-0.5 rounded bg-cyan-400/20 text-cyan-200 shrink-0'
      : 'font-mono-tabular text-[10px] px-2 py-0.5 rounded bg-slate-900 text-slate-400 shrink-0';
    badge.textContent = state.networkedIaccs ? 'ON' : 'OFF';
    btn.append(left, badge);
    btn.addEventListener('click', () => {
      this.callbacks.onToggleNetworkedIaccs();
    });
    iaccsRow.append(btn, createHelpButton('networked_iaccs', this.scope));

    const desc = document.createElement('p');
    desc.className = 'text-[10px] leading-snug text-slate-400';
    desc.textContent = state.networkedIaccs
      ? 'AWACS or elevated hilltop sensors cue valley-masked ground SAMs (+2s handoff · 0.94× Pk).'
      : 'Autonomous mode: each SAM engages only threats visible to its own organic radar.';

    const groundSams = state.radars.filter((r) => {
      const cat = RADAR_PRESETS[r.presetId].category;
      return cat !== 'airborne' && cat !== 'ewr';
    });
    const allAmbush = groundSams.length > 0 && groundSams.every((r) => r.emconMode === 'ambush');

    const emconAllBtn = document.createElement('button');
    emconAllBtn.id = `${this.scope}-sim-emcon-all-toggle`;
    emconAllBtn.type = 'button';
    emconAllBtn.setAttribute('aria-pressed', allAmbush ? 'true' : 'false');
    emconAllBtn.className = allAmbush
      ? 'w-full min-h-[40px] px-3 rounded-xl text-[11px] font-semibold flex items-center justify-between gap-2 bg-fuchsia-500/20 text-fuchsia-100 border border-fuchsia-400/50 cursor-pointer transition-colors'
      : 'w-full min-h-[40px] px-3 rounded-xl text-[11px] font-medium flex items-center justify-between gap-2 bg-slate-800/80 text-slate-300 border border-slate-700/50 hover:text-white cursor-pointer transition-colors';
    const eLeft = document.createElement('span');
    eLeft.textContent = 'All SAMs EMCON Ambush (RF-Silent > 65%)';
    const eBadge = document.createElement('span');
    eBadge.className = allAmbush
      ? 'font-mono-tabular text-[10px] font-bold px-2 py-0.5 rounded bg-fuchsia-400/20 text-fuchsia-200'
      : 'font-mono-tabular text-[10px] px-2 py-0.5 rounded bg-slate-900 text-slate-400';
    eBadge.textContent = allAmbush ? 'AMBUSH' : 'ALWAYS-ON';
    emconAllBtn.append(eLeft, eBadge);
    emconAllBtn.addEventListener('click', () => {
      this.callbacks.onSetAllSamsEmcon(allAmbush ? 'always_on' : 'ambush');
    });

    card.append(iaccsRow, desc, emconAllBtn);
    return card;
  }

  private buildVulnerabilityRoseCard(state: ScenarioState): HTMLElement {
    const card = document.createElement('div');
    card.id = `${this.scope}-rose-card`;
    card.className = 'rounded-xl bg-slate-900/75 border border-slate-700/50 p-3 space-y-2.5';

    const head = document.createElement('div');
    head.className = 'flex items-center justify-between gap-2';
    const title = document.createElement('span');
    title.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-emerald-300';
    title.textContent = '360° Threat-Axis Vulnerability Rose';

    const rightTag = document.createElement('span');
    if (state.roseStale && state.roseResult) {
      rightTag.id = `${this.scope}-rose-stale-badge`;
      rightTag.className =
        'font-mono-tabular text-[9px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200';
      rightTag.textContent = 'Outdated — Re-scan';
    } else if (state.roseResult) {
      rightTag.className = 'font-mono-tabular text-[10px] text-slate-400';
      rightTag.textContent = `${state.roseResult.computeTimeMs}ms`;
    }
    head.append(title, rightTag);

    const ctrlRow = document.createElement('div');
    ctrlRow.className = 'flex items-center gap-1.5';

    const corridorGroup = document.createElement('div');
    corridorGroup.className = 'grid grid-cols-3 gap-1 shrink-0';
    for (const km of ROSE_CORRIDOR_OPTIONS) {
      const btn = document.createElement('button');
      btn.id = `${this.scope}-rose-km-${km}`;
      btn.type = 'button';
      const active = state.roseCorridorKm === km;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.textContent = `${km}k`;
      btn.className = active
        ? 'min-h-[38px] px-2 rounded-lg font-mono-tabular text-[10px] font-semibold bg-emerald-500/18 text-emerald-200 border border-emerald-500/45 cursor-pointer'
        : 'min-h-[38px] px-2 rounded-lg font-mono-tabular text-[10px] text-slate-400 bg-slate-800/75 border border-slate-700/50 hover:text-slate-200 cursor-pointer';
      btn.addEventListener('click', () => {
        this.callbacks.onSetRoseCorridorKm(km);
      });
      corridorGroup.append(btn);
    }

    const scanBtn = document.createElement('button');
    scanBtn.id = `${this.scope}-rose-scan-btn`;
    scanBtn.type = 'button';
    scanBtn.disabled = state.roseRunning || !state.defendedTargetId;
    scanBtn.textContent = state.roseRunning
      ? (state.roseProgressText ?? 'Scanning 360°…')
      : state.roseStale
        ? 'Re-scan 360°'
        : 'Scan 360°';
    scanBtn.className =
      'flex-1 min-h-[38px] px-2.5 rounded-lg text-[11px] font-semibold bg-emerald-500/20 text-emerald-100 border border-emerald-400/50 hover:bg-emerald-500/30 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors';
    scanBtn.addEventListener('click', () => {
      this.callbacks.onRunVulnerabilityRose();
    });

    ctrlRow.append(corridorGroup, scanBtn);
    card.append(head, ctrlRow);

    if (state.roseResult) {
      const r = state.roseResult;
      const scoreLine = document.createElement('div');
      scoreLine.id = `${this.scope}-rose-score`;
      scoreLine.className =
        'font-mono-tabular text-[11px] flex items-center justify-between bg-black/30 border border-slate-700/40 rounded-lg px-2.5 py-1.5';
      const leftScore = document.createElement('span');
      leftScore.className = 'text-slate-200 font-semibold';
      leftScore.textContent = `${r.defendedCount} / 36 defended · ${r.perimeterSecurityPct.toFixed(1)}%`;
      const rightCounts = document.createElement('span');
      rightCounts.className = 'text-[10px] text-slate-400';
      rightCounts.textContent = `${r.marginalCount} marg · ${r.blindCount} blind`;
      scoreLine.append(leftScore, rightCounts);

      const roseSvg = buildVulnerabilityRoseSvg(r, this.scope, (bearing) => {
        this.callbacks.onSelectRoseBearing(bearing);
      });

      card.append(scoreLine, roseSvg);
    } else {
      const hint = document.createElement('p');
      hint.className = 'text-[11px] text-slate-400 leading-snug';
      hint.textContent = state.defendedTargetId
        ? 'Scan 36 inbound compass bearings (every 10°) to reveal terrain blind corridors around the active target.'
        : 'Select a Defended Target above to run a 360° perimeter vulnerability scan.';
      card.append(hint);
    }

    return card;
  }

  private buildOptimizerCard(state: ScenarioState): HTMLElement {
    const card = document.createElement('div');
    card.id = `${this.scope}-optimizer-card`;
    card.className = 'rounded-xl bg-slate-900/75 border border-slate-700/50 p-3 space-y-2.5';

    const head = document.createElement('div');
    head.className = 'flex items-center justify-between gap-2';
    const title = document.createElement('span');
    title.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-cyan-300';
    title.textContent = 'Terrain Gap-Filler Site Optimizer';
    const ringTag = document.createElement('span');
    ringTag.className = 'font-mono-tabular text-[10px] text-slate-400';
    ringTag.textContent = `${state.optimizerMinRadiusKm}–${state.optimizerMaxRadiusKm} km ring`;
    head.append(title, ringTag);

    const row = document.createElement('div');
    row.className = 'flex items-center gap-1.5';

    const defenderFaction = getActiveDefenderFaction(state);
    const optimizerOptions = getOptimizerPresetsForFaction(
      defenderFaction,
      state.sandboxUnlockFactions,
    );

    const presetSelect = document.createElement('select');
    presetSelect.id = `${this.scope}-opt-preset-select`;
    presetSelect.setAttribute('aria-label', 'Gap-filler SAM preset');
    presetSelect.className =
      'min-h-[40px] rounded-lg bg-[#0b0f14] border border-slate-600/50 px-2 text-[11px] text-slate-100 focus:outline-none focus:border-cyan-400/70 cursor-pointer shrink-0';
    for (const pid of optimizerOptions) {
      const opt = document.createElement('option');
      opt.value = pid;
      opt.textContent = RADAR_PRESETS[pid].shortName;
      opt.className = 'bg-[#0f141b]';
      presetSelect.append(opt);
    }
    presetSelect.value = optimizerOptions.includes(state.optimizerPresetId)
      ? state.optimizerPresetId
      : (optimizerOptions[0] ?? state.optimizerPresetId);
    presetSelect.addEventListener('change', () => {
      const val = presetSelect.value as RadarPresetId;
      this.callbacks.onSetOptimizerPreset(val);
    });

    const optBtn = document.createElement('button');
    optBtn.id = `${this.scope}-opt-run-btn`;
    optBtn.type = 'button';
    optBtn.disabled = state.optimizerRunning || !state.defendedTargetId;
    optBtn.textContent = state.optimizerRunning
      ? (state.optimizerProgressText ?? 'Scoring ridges…')
      : 'Suggest Optimal Site';
    optBtn.className =
      'flex-1 min-h-[40px] px-2.5 rounded-lg text-[11px] font-semibold bg-cyan-500/20 text-cyan-100 border border-cyan-400/50 hover:bg-cyan-500/30 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors';
    optBtn.addEventListener('click', () => {
      this.callbacks.onRunSiteOptimizer();
    });

    row.append(presetSelect, optBtn);
    card.append(head, row);

    const optRes = state.optimizerResult;
    if (optRes) {
      if (optRes.message) {
        const msg = document.createElement('div');
        msg.id = `${this.scope}-opt-message`;
        msg.className =
          'rounded-lg bg-emerald-500/12 border border-emerald-500/35 px-2.5 py-2 text-[11px] text-emerald-200 leading-snug';
        msg.textContent = optRes.message;
        card.append(msg);
      }

      if (optRes.candidates.length > 0) {
        const list = document.createElement('div');
        list.id = `${this.scope}-opt-candidates`;
        list.className = 'space-y-1.5';

        for (const cand of optRes.candidates) {
          const item = document.createElement('div');
          item.className =
            'rounded-lg bg-black/30 border border-cyan-500/30 p-2 flex items-center justify-between gap-2';

          const info = document.createElement('div');
          info.className = 'min-w-0 space-y-0.5';

          const l1 = document.createElement('div');
          l1.className = 'text-[11px] font-semibold text-slate-100 truncate';
          l1.textContent = `#${cand.rank} · ${cand.elevationM.toLocaleString()} m ridge (${cand.distanceFromTargetKm} km ${cand.bearingFromTargetDeg}°)`;

          const l2 = document.createElement('div');
          l2.className = 'font-mono-tabular text-[10px] text-cyan-300';
          l2.textContent =
            `Closes +${cand.blindBearingsClosed} blind · ${cand.baselineSecurityPct.toFixed(0)}% → ${cand.projectedSecurityPct.toFixed(0)}%`;

          info.append(l1, l2);

          const deployBtn = document.createElement('button');
          deployBtn.id = `${this.scope}-opt-deploy-${cand.rank}`;
          deployBtn.type = 'button';
          deployBtn.textContent = 'Deploy';
          deployBtn.className =
            'min-h-[36px] px-2.5 rounded-lg text-[11px] font-semibold bg-emerald-500/20 text-emerald-100 border border-emerald-400/50 hover:bg-emerald-500/32 cursor-pointer shrink-0 transition-colors';
          deployBtn.addEventListener('click', () => {
            this.callbacks.onDeployOptimizedCandidate(cand);
          });

          item.append(info, deployBtn);
          list.append(item);
        }

        card.append(list);
      }
    } else {
      const hint = document.createElement('p');
      hint.className = 'text-[10px] text-slate-400 leading-snug';
      hint.textContent =
        'Evaluates land ridges (>0.5 m DEM) to find the Top 3 gap-filler sites that close the most blind corridors.';
      card.append(hint);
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
    const trialHeader = document.createElement('div');
    trialHeader.className = 'flex items-center gap-1';
    const trialLabel = document.createElement('div');
    trialLabel.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400';
    trialLabel.textContent = 'Monte Carlo Trials';
    trialHeader.append(trialLabel, createHelpButton('monte_carlo_ci', this.scope));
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
    trialBlock.append(trialHeader, trialGrid);

    // Firing Doctrine (WRA) row
    const docBlock = document.createElement('div');
    docBlock.className = 'space-y-1.5';
    const docHeader = document.createElement('div');
    docHeader.className = 'flex items-center gap-1';
    const docLabel = document.createElement('div');
    docLabel.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400';
    docLabel.textContent = 'Firing Doctrine (WRA)';
    docHeader.append(docLabel, createHelpButton('firing_doctrine', this.scope));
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
    docBlock.append(docHeader, docGrid, docCaptionEl);

    // Raid Size (1..24), Decoys (0..12) + SEAD ARMs (0..6) sliders
    const raidBlock = document.createElement('div');
    raidBlock.className = 'grid grid-cols-2 gap-2.5';

    let draftRaidSize = cfg.raidSize;
    let draftDecoyCount = cfg.decoyCount;
    let draftSeadArms = cfg.seadArmCount ?? 0;
    const hasRoute = state.waypoints.length >= 2;

    const formatRunLabel = (raidSz: number, decoys: number, seadArms: number): string =>
      state.simRunning
        ? (state.simProgressText ?? 'Simulating…')
        : !hasRoute
          ? 'Plot or Auto-Plot a Route First'
          : `Run ${cfg.trials.toLocaleString()} Trials (${raidSz}w${decoys > 0 ? `+${decoys}d` : ''}${seadArms > 0 ? `+${seadArms}arm` : ''})`;

    // Run Simulation primary CTA (created early so slider input updates its label in-place without rebuilding DOM)
    const runBtn = document.createElement('button');
    runBtn.id = `${this.scope}-sim-run-btn`;
    runBtn.type = 'button';
    runBtn.disabled = state.simRunning || !hasRoute;
    runBtn.textContent = formatRunLabel(draftRaidSize, draftDecoyCount, draftSeadArms);
    runBtn.className =
      'w-full min-h-[44px] rounded-xl text-xs font-semibold tracking-wide bg-emerald-500/22 text-emerald-100 border border-emerald-400/55 hover:bg-emerald-500/32 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors shadow-lg shadow-emerald-950/30';
    runBtn.addEventListener('click', () => {
      this.callbacks.onRunSimulation();
    });

    const makeRangeControl = (
      id: string,
      title: string,
      value: number,
      min: number,
      max: number,
      unit: string,
      onLiveInput: (val: number) => void,
      onCommit: (val: number) => void,
      helpTopic?: HelpTopicId,
    ): HTMLElement => {
      const box = document.createElement('div');
      box.className = 'space-y-1';
      const top = document.createElement('div');
      top.className = 'flex items-center justify-between gap-1';
      const lblGroup = document.createElement('span');
      lblGroup.className = 'inline-flex items-center gap-1 min-w-0';
      const lbl = document.createElement('label');
      lbl.htmlFor = id;
      lbl.className = 'text-[10px] font-semibold uppercase tracking-wider text-slate-400 truncate';
      lbl.textContent = title;
      lblGroup.append(lbl);
      if (helpTopic) {
        lblGroup.append(createHelpButton(helpTopic, this.scope));
      }
      const valEl = document.createElement('span');
      valEl.id = `${id}-val`;
      valEl.className = 'font-mono-tabular text-xs font-semibold text-emerald-300 shrink-0';
      valEl.textContent = `${value}${unit}`;
      top.append(lblGroup, valEl);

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
        onLiveInput(nextVal);
      });
      input.addEventListener('change', () => {
        onCommit(Number(input.value));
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
        (v) => {
          draftRaidSize = v;
          runBtn.textContent = formatRunLabel(draftRaidSize, draftDecoyCount, draftSeadArms);
        },
        (v) => this.callbacks.onUpdateSimConfig({ raidSize: v }),
      ),
      makeRangeControl(
        `${this.scope}-sim-decoy-slider`,
        'Decoys',
        cfg.decoyCount,
        0,
        12,
        '',
        (v) => {
          draftDecoyCount = v;
          runBtn.textContent = formatRunLabel(draftRaidSize, draftDecoyCount, draftSeadArms);
        },
        (v) => this.callbacks.onUpdateSimConfig({ decoyCount: v }),
      ),
    );

    const seadControl = makeRangeControl(
      `${this.scope}-sim-sead-slider`,
      'SEAD ARMs (RudraM-II Escort)',
      cfg.seadArmCount ?? 0,
      0,
      6,
      '',
      (v) => {
        draftSeadArms = v;
        runBtn.textContent = formatRunLabel(draftRaidSize, draftDecoyCount, draftSeadArms);
      },
      (v) => this.callbacks.onUpdateSimConfig({ seadArmCount: v }),
      'sead_arms',
    );

    const activeAxisCount = state.attackAxes.filter((a) => a.waypoints.length >= 2).length;
    const totControl =
      activeAxisCount > 1
        ? makeRangeControl(
            `${this.scope}-sim-tot-slider`,
            `Multi-Axis TOT Window (${activeAxisCount} axes)`,
            cfg.totWindowSec ?? 10,
            0,
            60,
            's',
            () => {
              // Live readout updated in-place by makeRangeControl
            },
            (v) => this.callbacks.onUpdateSimConfig({ totWindowSec: v }),
          )
        : null;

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

    card.append(
      trialBlock,
      docBlock,
      raidBlock,
      seadControl,
      ...(totControl ? [totControl] : []),
      arrivalRow,
      seedRow,
      runBtn,
    );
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

      if (state.abBaseline) {
        const pinnedRow = document.createElement('div');
        pinnedRow.className = 'space-y-1.5 pt-2 border-t panel-divider';
        const tag = document.createElement('div');
        tag.className = 'font-mono-tabular text-[10px] text-cyan-300 truncate';
        tag.textContent = `Pinned A: ${state.abBaseline.configTag}`;

        const btnRow = document.createElement('div');
        btnRow.className = 'flex items-center gap-1.5';

        const cmpBtn = document.createElement('button');
        cmpBtn.id = `${this.scope}-sim-compare-b-btn`;
        cmpBtn.type = 'button';
        cmpBtn.disabled = state.simRunning || state.waypoints.length < 2;
        cmpBtn.textContent = `Compare B (Same Seed #${state.abBaseline.seed})`;
        cmpBtn.className =
          'flex-1 min-h-[38px] px-2 rounded-lg text-[11px] font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-500/45 hover:bg-emerald-500/30 disabled:opacity-50 cursor-pointer';
        cmpBtn.addEventListener('click', () => {
          this.callbacks.onCompareBaselineSameSeed();
        });

        const clrBtn = document.createElement('button');
        clrBtn.id = `${this.scope}-sim-clear-baseline-btn`;
        clrBtn.type = 'button';
        clrBtn.textContent = 'Clear A';
        clrBtn.className =
          'min-h-[38px] px-2 rounded-lg text-[11px] font-medium text-slate-400 bg-slate-800/80 border border-slate-700/50 hover:text-slate-200 cursor-pointer';
        clrBtn.addEventListener('click', () => {
          this.callbacks.onClearBaseline();
        });

        btnRow.append(cmpBtn, clrBtn);
        pinnedRow.append(tag, btnRow);
        wrap.append(pinnedRow);
      }

      return wrap;
    }

    const top = document.createElement('div');
    top.className = 'flex items-center justify-between gap-2 flex-wrap';
    const title = document.createElement('span');
    title.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-300';
    title.textContent = `Simulation Results (${res.computeTimeMs}ms)`;

    const rightTag = document.createElement('span');
    if (state.simStale) {
      rightTag.id = `${this.scope}-sim-stale-badge`;
      rightTag.className =
        'font-mono-tabular text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-400/45';
      rightTag.textContent = 'Outdated — Re-run';
    } else {
      rightTag.className = 'font-mono-tabular text-[10px] text-slate-400';
      rightTag.textContent = res.networkedIaccs
        ? `IACCS ON · SEED ${res.seed}`
        : `SEED ${res.seed}`;
    }
    top.append(title, rightTag);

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
      `95% Wilson CI: ${res.penetrationCi95.lowerPct.toFixed(1)}%–${res.penetrationCi95.upperPct.toFixed(1)}% · Weapon leaker rate: ${res.weaponLeakerRatePct.toFixed(1)}%` +
      (res.remoteCuedKills > 0 ? ` · ${res.remoteCuedKills} remote-cued kills` : '');

    headline.append(penMain, penCi);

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

    if (
      (res.radarsSuppressedMean ?? 0) > 0 ||
      (res.ewBurnThroughDegradationPct ?? 0) > 0 ||
      (state.simConfig.seadArmCount ?? 0) > 0
    ) {
      kpiGrid.append(
        mkKpi(
          'SEAD SUPPRESSED',
          `${(res.radarsSuppressedMean ?? 0).toFixed(2)} sites`,
          `${state.simConfig.seadArmCount ?? 0} SEAD ARM${(state.simConfig.seadArmCount ?? 0) === 1 ? '' : 's'} / trial`,
          (res.radarsSuppressedMean ?? 0) > 0 ? 'text-rose-300' : 'text-slate-200',
        ),
        mkKpi(
          'EW BURN-THROUGH',
          `-${(res.ewBurnThroughDegradationPct ?? 0).toFixed(1)}% rng`,
          state.standoffJammer.enabled || state.selfProtectionJamming
            ? `${state.standoffJammer.enabled ? 'SOJ' : ''}${state.standoffJammer.enabled && state.selfProtectionJamming ? ' + ' : ''}${state.selfProtectionJamming ? 'SPJ' : ''} active`
            : 'No active jamming',
          (res.ewBurnThroughDegradationPct ?? 0) > 0 ? 'text-fuchsia-300' : 'text-slate-300',
        ),
      );
    }

    if (res.raidSize > 1 || res.decoyCount > 0 || (state.simConfig.seadArmCount ?? 0) > 0) {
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

    if (res.c2DegradedTrialPct !== undefined) {
      kpiGrid.append(
        mkKpi(
          'IACCS C2 DEGRADED',
          `${res.c2DegradedTrialPct.toFixed(1)}% trials`,
          res.c2DegradedTrialPct > 0
            ? 'Autonomous fallback after DEAD'
            : 'C2 datalink survived all trials',
          res.c2DegradedTrialPct > 0 ? 'text-indigo-300' : 'text-emerald-300',
        ),
      );
    }

    wrap.append(top, headline, kpiGrid);

    if (res.axisResults && res.axisResults.length > 1) {
      const axisSec = document.createElement('div');
      axisSec.id = `${this.scope}-sim-axis-breakdown`;
      axisSec.className = 'space-y-1.5 pt-1 border-t panel-divider';
      const aTitle = document.createElement('div');
      aTitle.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-amber-300';
      aTitle.textContent = `Per-Axis Pincer Breakdown (${res.axisResults.length} Axes)`;
      axisSec.append(aTitle);

      for (const ax of res.axisResults) {
        const row = document.createElement('div');
        row.className = 'space-y-0.5';

        const textRow = document.createElement('div');
        textRow.className = 'flex items-center justify-between gap-2 text-[11px]';
        const nameEl = document.createElement('span');
        nameEl.className = 'text-slate-200 truncate font-medium';
        nameEl.textContent = `${ax.label} (${ax.weaponsAllocated}w)`;
        const valEl = document.createElement('span');
        valEl.className = 'font-mono-tabular text-[10px] text-amber-300 shrink-0';
        valEl.textContent = `${ax.penetrationRatePct.toFixed(1)}% pen · ${ax.meanLeakers.toFixed(2)} lkr`;
        textRow.append(nameEl, valEl);

        const track = document.createElement('div');
        track.className = 'h-1.5 w-full rounded-full bg-slate-800 overflow-hidden';
        const fill = document.createElement('div');
        fill.className = ax.penetrationRatePct >= 50 ? 'h-full rounded-full bg-rose-400' : 'h-full rounded-full bg-amber-400';
        fill.style.width = `${Math.max(0, Math.min(100, ax.penetrationRatePct))}%`;
        track.append(fill);

        row.append(textRow, track);
        axisSec.append(row);
      }
      wrap.append(axisSec);
    }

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

    // ── Same-Seed A/B Defense Layout Diff ──────────────────────────────────────
    const abSection = document.createElement('div');
    abSection.className = 'space-y-2 pt-2 border-t panel-divider';

    const abBtnRow = document.createElement('div');
    abBtnRow.className = 'flex items-center gap-1.5';

    const pinBtn = document.createElement('button');
    pinBtn.id = `${this.scope}-sim-pin-baseline-btn`;
    pinBtn.type = 'button';
    pinBtn.textContent = state.abBaseline ? 'Re-Pin Baseline (A)' : 'Pin Baseline (A)';
    pinBtn.className =
      'flex-1 min-h-[38px] px-2 rounded-lg text-[11px] font-semibold bg-cyan-500/16 text-cyan-200 border border-cyan-500/40 hover:bg-cyan-500/26 cursor-pointer transition-colors';
    pinBtn.addEventListener('click', () => {
      this.callbacks.onPinBaseline();
    });
    abBtnRow.append(pinBtn);

    if (state.abBaseline) {
      const cmpBtn = document.createElement('button');
      cmpBtn.id = `${this.scope}-sim-compare-b-btn`;
      cmpBtn.type = 'button';
      cmpBtn.disabled = state.simRunning || state.waypoints.length < 2;
      cmpBtn.textContent = `Compare B (#${state.abBaseline.seed})`;
      cmpBtn.className =
        'flex-1 min-h-[38px] px-2 rounded-lg text-[11px] font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-500/45 hover:bg-emerald-500/30 disabled:opacity-50 cursor-pointer transition-colors';
      cmpBtn.addEventListener('click', () => {
        this.callbacks.onCompareBaselineSameSeed();
      });

      const clrBtn = document.createElement('button');
      clrBtn.id = `${this.scope}-sim-clear-baseline-btn`;
      clrBtn.type = 'button';
      clrBtn.textContent = 'Clear A';
      clrBtn.className =
        'min-h-[38px] px-2 rounded-lg text-[11px] font-medium text-slate-400 bg-slate-800/80 border border-slate-700/50 hover:text-slate-200 cursor-pointer';
      clrBtn.addEventListener('click', () => {
        this.callbacks.onClearBaseline();
      });

      abBtnRow.append(cmpBtn, clrBtn);
    }
    abBtnRow.append(createHelpButton('ab_diff', this.scope));
    abSection.append(abBtnRow);

    if (state.abBaseline) {
      const base = state.abBaseline;
      const delta = computeAbComparisonDelta(base, res);

      const abBox = document.createElement('div');
      abBox.id = `${this.scope}-sim-ab-table`;
      abBox.className = 'rounded-lg bg-black/35 border border-cyan-500/30 p-2 space-y-1.5';

      const abHead = document.createElement('div');
      abHead.className = 'flex items-center justify-between gap-1 text-[10px] font-mono-tabular';
      const baseTag = document.createElement('span');
      baseTag.className = 'text-cyan-300 font-semibold truncate';
      baseTag.textContent = `A: ${base.configTag}`;
      const seedBadge = document.createElement('span');
      seedBadge.className = delta.sameSeed
        ? 'shrink-0 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[9px]'
        : 'shrink-0 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[9px]';
      seedBadge.textContent = delta.sameSeed ? `SAME SEED #${base.seed}` : 'DIFF SEED';
      abHead.append(baseTag, seedBadge);
      abBox.append(abHead);

      const mkDeltaRow = (
        metric: string,
        aText: string,
        bText: string,
        dVal: number | null,
        unit: string,
        decimals: number,
      ): HTMLElement => {
        const row = document.createElement('div');
        row.className =
          'flex items-center justify-between gap-2 text-[10px] font-mono-tabular border-t border-slate-800/70 pt-1';
        const mEl = document.createElement('span');
        mEl.className = 'text-slate-300 truncate';
        mEl.textContent = metric;

        const rEl = document.createElement('div');
        rEl.className = 'flex items-center gap-1.5 shrink-0';
        const vals = document.createElement('span');
        vals.className = 'text-slate-400';
        vals.textContent = `${aText} → ${bText}`;

        const badge = document.createElement('span');
        if (dVal === null) {
          badge.className = 'px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-semibold';
          badge.textContent = 'Δ —';
        } else if (Math.abs(dVal) < 0.005) {
          badge.className = 'px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-semibold';
          badge.textContent = `0${unit}`;
        } else {
          // Negative B - A = defense improvement across all 5 metrics (incl. Def/Off CER)
          const improved = dVal < 0;
          badge.className = improved
            ? 'px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold'
            : 'px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 font-bold';
          const sign = dVal > 0 ? '+' : '';
          badge.textContent = `${sign}${dVal.toFixed(decimals)}${unit}`;
        }
        rEl.append(vals, badge);
        row.append(mEl, rEl);
        return row;
      };

      const aCer =
        base.result.costExchangeRatio !== null ? `${base.result.costExchangeRatio.toFixed(2)}:1` : '—';
      const bCer = res.costExchangeRatio !== null ? `${res.costExchangeRatio.toFixed(2)}:1` : '—';

      abBox.append(
        mkDeltaRow(
          'Penetration Rate',
          `${base.result.penetrationRatePct.toFixed(1)}%`,
          `${res.penetrationRatePct.toFixed(1)}%`,
          delta.penetrationDeltaPct,
          '%',
          1,
        ),
        mkDeltaRow(
          'Mission-Kill Risk',
          `${base.result.missionKillRatePct.toFixed(1)}%`,
          `${res.missionKillRatePct.toFixed(1)}%`,
          delta.missionKillDeltaPct,
          '%',
          1,
        ),
        mkDeltaRow(
          'Mean Interceptors',
          `${base.result.meanInterceptorsFired.toFixed(1)}`,
          `${res.meanInterceptorsFired.toFixed(1)}`,
          delta.interceptorsDelta,
          '',
          1,
        ),
        mkDeltaRow(
          'Radars Suppressed',
          `${(base.result.radarsSuppressedMean ?? 0).toFixed(2)}`,
          `${(res.radarsSuppressedMean ?? 0).toFixed(2)}`,
          delta.suppressedRadarsDelta,
          '',
          2,
        ),
        mkDeltaRow(
          'Cost-Exchange (D:O)',
          aCer,
          bCer,
          delta.costExchangeDelta,
          '',
          2,
        ),
      );
      abSection.append(abBox);
    }

    wrap.append(abSection);
    return wrap;
  }

  private buildSensitivitySweepCard(state: ScenarioState): HTMLElement {
    const card = document.createElement('div');
    card.id = `${this.scope}-sweep-card`;
    card.className = 'rounded-xl bg-slate-900/75 border border-slate-700/50 p-3 space-y-2.5';

    const header = document.createElement('div');
    header.className = 'flex items-center justify-between gap-2';
    const titleGroup = document.createElement('span');
    titleGroup.className = 'inline-flex items-center gap-1';
    const title = document.createElement('span');
    title.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-cyan-300';
    title.textContent = 'Parametric Sensitivity Sweep';
    titleGroup.append(title, createHelpButton('sensitivity_sweep', this.scope));
    header.append(titleGroup);

    if (state.sweepResult && state.sweepStale) {
      const stale = document.createElement('span');
      stale.id = `${this.scope}-sweep-stale-badge`;
      stale.className =
        'px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/45 text-[9px] font-semibold text-amber-200';
      stale.textContent = 'Outdated';
      header.append(stale);
    } else if (state.sweepResult) {
      const meta = document.createElement('span');
      meta.className = 'font-mono-tabular text-[10px] text-slate-400';
      meta.textContent = `${state.sweepResult.trialsPerPoint}t/pt · ${state.sweepResult.computeTimeMs}ms`;
      header.append(meta);
    }

    // 3-button Axis selector
    const axisGrid = document.createElement('div');
    axisGrid.className = 'grid grid-cols-3 gap-1';
    const activeThreat = THREAT_PRESETS[state.threatId];
    const isBallisticActive =
      activeThreat.flightProfile === 'ballistic' || activeThreat.flightProfile === 'quasi_ballistic';
    const axes: readonly { readonly id: SensitivitySweepAxis; readonly label: string }[] = [
      { id: 'altitude', label: isBallisticActive ? 'Apogee (km)' : 'Altitude (AGL)' },
      { id: 'salvo', label: 'Salvo Size' },
      { id: 'rcs', label: 'Target RCS' },
    ];
    for (const ax of axes) {
      const btn = document.createElement('button');
      btn.id = `${this.scope}-sweep-axis-${ax.id}`;
      btn.type = 'button';
      const active = state.sweepAxis === ax.id;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.textContent = ax.label;
      btn.className = active
        ? 'min-h-[38px] px-1.5 rounded-lg text-[11px] font-semibold bg-cyan-500/20 text-cyan-200 border border-cyan-500/45 cursor-pointer'
        : 'min-h-[38px] px-1.5 rounded-lg text-[11px] font-medium text-slate-300 bg-slate-800/75 border border-slate-700/50 hover:text-white cursor-pointer';
      btn.addEventListener('click', () => {
        this.callbacks.onUpdateSweepConfig({ axis: ax.id });
      });
      axisGrid.append(btn);
    }

    // Trials-per-point + Run Sweep row
    const actionRow = document.createElement('div');
    actionRow.className = 'flex items-center gap-1.5';

    const trialsWrap = document.createElement('div');
    trialsWrap.className = 'grid grid-cols-3 gap-1 shrink-0';
    for (const count of [30, 50, 100]) {
      const tBtn = document.createElement('button');
      tBtn.id = `${this.scope}-sweep-trials-${count}`;
      tBtn.type = 'button';
      const active = state.sweepTrialsPerPoint === count;
      tBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
      tBtn.textContent = `${count}t`;
      tBtn.className = active
        ? 'min-h-[40px] px-2 rounded-lg font-mono-tabular text-[11px] font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-500/45 cursor-pointer'
        : 'min-h-[40px] px-2 rounded-lg font-mono-tabular text-[11px] text-slate-400 bg-slate-800/75 border border-slate-700/50 hover:text-slate-200 cursor-pointer';
      tBtn.addEventListener('click', () => {
        this.callbacks.onUpdateSweepConfig({ trialsPerPoint: count });
      });
      trialsWrap.append(tBtn);
    }

    const hasRoute = state.waypoints.length >= 2;
    const runSweepBtn = document.createElement('button');
    runSweepBtn.id = `${this.scope}-sweep-run-btn`;
    runSweepBtn.type = 'button';
    runSweepBtn.disabled = state.sweepRunning || !hasRoute;
    runSweepBtn.textContent = state.sweepRunning
      ? (state.sweepProgressText ?? 'Sweeping…')
      : !hasRoute
        ? 'Plot Route First'
        : 'Run Sweep';
    runSweepBtn.className =
      'flex-1 min-h-[40px] px-2.5 rounded-lg text-xs font-semibold bg-cyan-500/20 text-cyan-100 border border-cyan-400/50 hover:bg-cyan-500/30 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors';
    runSweepBtn.addEventListener('click', () => {
      this.callbacks.onRunSensitivitySweep();
    });

    actionRow.append(trialsWrap, runSweepBtn);
    card.append(header, axisGrid, actionRow);

    if (state.sweepResult) {
      card.append(buildSensitivitySweepChart(state.sweepResult, this.scope));
    }

    return card;
  }

  private buildExportDataCard(state: ScenarioState): HTMLElement {
    const card = document.createElement('div');
    card.id = `${this.scope}-export-data-card`;
    card.className = 'rounded-xl bg-slate-900/75 border border-slate-700/50 p-3 space-y-2';

    const header = document.createElement('div');
    header.className = 'flex items-center justify-between gap-2';
    const title = document.createElement('span');
    title.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-300';
    title.textContent = 'Export Research Data';
    const sub = document.createElement('span');
    sub.className = 'font-mono-tabular text-[10px] text-slate-500';
    sub.textContent = 'R · Python · QGIS';
    header.append(title, sub);

    const grid = document.createElement('div');
    grid.className = 'grid grid-cols-3 gap-1.5';

    const mkExportBtn = (
      id: string,
      label: string,
      titleAttr: string,
      onClick: () => void,
    ): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.id = id;
      btn.type = 'button';
      btn.title = titleAttr;
      btn.textContent = label;
      btn.className =
        'min-h-[44px] px-2 rounded-lg font-mono-tabular text-[11px] font-semibold bg-slate-800/90 text-slate-100 border border-slate-600/55 hover:border-emerald-400/60 hover:text-emerald-200 cursor-pointer transition-colors';
      btn.addEventListener('click', onClick);
      return btn;
    };

    const csvLabel = state.sweepResult ? 'Sweep CSV' : 'Trials CSV';
    const csvTip = state.sweepResult
      ? 'Download tidy sensitivity sweep table (blindspot-sweep.csv)'
      : 'Download tidy per-trial Monte Carlo table (blindspot-trials.csv)';

    grid.append(
      mkExportBtn(`${this.scope}-export-csv-btn`, csvLabel, csvTip, () =>
        this.callbacks.onExportCsv(),
      ),
      mkExportBtn(
        `${this.scope}-export-json-btn`,
        'JSON',
        'Download reproducible study bundle (blindspot-report.json)',
        () => this.callbacks.onExportJson(),
      ),
      mkExportBtn(
        `${this.scope}-export-geojson-btn`,
        'GeoJSON',
        'Download RFC 7946 GIS layers for QGIS (blindspot-layers.geojson)',
        () => this.callbacks.onExportGeoJson(),
      ),
    );

    card.append(header, grid);
    return card;
  }
}
