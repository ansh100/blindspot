import { RADAR_PRESETS } from '../data';
import {
  effectiveStaticRadarRangeKm,
  evaluateUndergroundMslHint,
  FACTION_META,
  getAllowedPresetsForFaction,
  getLockedPresetsForFaction,
  isPresetAllowedForFaction,
} from '../physics';
import {
  MAX_AWACS_ALT_M,
  MAX_CUSTOM_AGL_M,
  MAX_CUSTOM_MSL_M,
  MAX_CUSTOM_RANGE_KM,
  MAX_RADAR_LABEL_LEN,
  MAX_RADARS,
  MAX_SECTOR_WIDTH_DEG,
  MIN_AWACS_ALT_M,
  MIN_CUSTOM_AGL_M,
  MIN_CUSTOM_MSL_M,
  MIN_CUSTOM_RANGE_KM,
  MIN_SECTOR_WIDTH_DEG,
  type MapInteractionMode,
  type RadarPatch,
} from '../state/store';
import type {
  AtmospherePreset,
  OperatorFaction,
  RadarPresetId,
  RadarSite,
  TargetProfile,
  ThreatProfile,
  ViewshedQuality,
  ViewshedStats,
} from '../types';
import { createHelpButton } from './helpPopover';

export interface RadarPanelState {
  readonly radars: readonly RadarSite[];
  readonly target: TargetProfile;
  readonly selectedRadarId: string | null;
  readonly interactionMode: MapInteractionMode;
  readonly stats: ViewshedStats | null;
  readonly atmosphere?: AtmospherePreset;
  readonly threat?: ThreatProfile;
  readonly defenderFaction: OperatorFaction;
  readonly sandboxUnlockFactions: boolean;
}

export interface RadarPanelCallbacks {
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
}

interface EditorRefs {
  readonly radarId: string;
  readonly presetId: RadarPresetId;
  readonly sectorEnabled: boolean;
  readonly mountReference: RadarSite['mountReference'];
  readonly nameInput: HTMLInputElement;
  readonly mastBtn: HTMLButtonElement | null;
  readonly emconBtn: HTMLButtonElement | null;
  readonly sectorBtn: HTMLButtonElement | null;
  readonly azValue: HTMLElement | null;
  readonly azSlider: HTMLInputElement | null;
  readonly bwValue: HTMLElement | null;
  readonly bwSlider: HTMLInputElement | null;
  readonly awacsValue: HTMLElement | null;
  readonly awacsSlider: HTMLInputElement | null;
  readonly customRangeValue: HTMLElement | null;
  readonly customRangeSlider: HTMLInputElement | null;
  readonly customMountValue: HTMLElement | null;
  readonly customMountSlider: HTMLInputElement | null;
}

interface RadarCardSummaryRefs {
  readonly labelEl: HTMLElement;
  readonly rangeEl: HTMLElement;
  readonly elevEl: HTMLElement;
  readonly eyeBtn: HTMLButtonElement;
  readonly tagsEl: HTMLElement;
}

function formatCoord(value: number, pos: string, neg: string): string {
  return `${Math.abs(value).toFixed(3)}°${value >= 0 ? pos : neg}`;
}

function eyeSvg(enabled: boolean): string {
  if (enabled) {
    return (
      '<svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z"/>' +
      '<circle cx="12" cy="12" r="2.8"/>' +
      '</svg>'
    );
  }
  return (
    '<svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="m3 3 18 18"/>' +
    '<path d="M10.6 6.2A9.9 9.9 0 0 1 12 6c6 0 9.5 6 9.5 6a17.6 17.6 0 0 1-3.1 3.9"/>' +
    '<path d="M6.6 6.6A17.7 17.7 0 0 0 2.5 12s3.5 6.5 9.5 6.5c1.6 0 3.1-.4 4.4-1"/>' +
    '</svg>'
  );
}

/**
 * Reusable Radars tab view for desktop drawer and mobile bottom sheet.
 * Patches slider readouts, stats, and hints in place when the selected radar and
 * structural editor flags stay unchanged so iOS touch drags and keyboard focus never drop.
 */
export class RadarPanel {
  private readonly scope: 'desktop' | 'mobile';
  private readonly callbacks: RadarPanelCallbacks;
  private pickerOpen = false;
  private lastStructureKey = '';
  private mythHeadlineEl: HTMLElement | null = null;
  private mythBarFillEl: HTMLElement | null = null;
  private mythSubEl: HTMLElement | null = null;
  private mslHintWrapEl: HTMLElement | null = null;
  private mslHintTextEl: HTMLElement | null = null;
  private activeCountEl: HTMLElement | null = null;
  private cardRefs = new Map<string, RadarCardSummaryRefs>();
  private editorRefs: EditorRefs | null = null;
  private latestState: RadarPanelState | null = null;
  private lastHeaderEl: HTMLElement | null = null;
  private lastSliderEmitMs = 0;

  constructor(scope: 'desktop' | 'mobile', callbacks: RadarPanelCallbacks) {
    this.scope = scope;
    this.callbacks = callbacks;
  }

  private getLatestRadar(radarId: string): RadarSite | undefined {
    return this.latestState?.radars.find((r) => r.id === radarId);
  }

  private computeStructureKey(state: RadarPanelState): string {
    const selected = state.radars.find((r) => r.id === state.selectedRadarId);
    const radarIds = state.radars.map((r) => r.id).join(',');
    return [
      radarIds,
      state.selectedRadarId ?? 'none',
      selected ? `${selected.presetId}:${selected.sectorEnabled ? 1 : 0}:${selected.mountReference}` : 'no-sel',
      this.pickerOpen ? 'picker-open' : 'picker-closed',
      state.interactionMode.kind,
      state.defenderFaction,
      state.sandboxUnlockFactions ? 'sb1' : 'sb0',
    ].join('|');
  }

  renderOrPatch(
    container: HTMLElement,
    headerEl: HTMLElement | null,
    state: RadarPanelState,
    forceRebuild = false,
  ): void {
    this.latestState = state;
    this.lastHeaderEl = headerEl;
    const nextKey = this.computeStructureKey(state);
    if (!forceRebuild && nextKey === this.lastStructureKey && this.mythHeadlineEl) {
      this.patch(state);
      return;
    }

    this.lastStructureKey = nextKey;
    this.cardRefs.clear();
    this.editorRefs = null;

    const frag = document.createDocumentFragment();
    if (headerEl) {
      frag.append(headerEl);
    }

    const section = document.createElement('section');
    section.className = 'space-y-2.5';

    section.append(this.buildMythVsRealityCard());
    section.append(this.buildLegendStrip());
    section.append(this.buildMslHintBanner());
    section.append(this.buildFactionLockBar(state));
    section.append(this.buildAddRadarSection(state));

    // Active site header
    const listHeader = document.createElement('div');
    listHeader.className = 'flex items-center justify-between pt-0.5';
    const listTitleGroup = document.createElement('span');
    listTitleGroup.className = 'inline-flex items-center gap-1';
    const listTitle = document.createElement('span');
    listTitle.className = 'text-[11px] font-semibold uppercase tracking-wider text-slate-300';
    listTitle.textContent = 'Deployed Sites';
    listTitleGroup.append(
      listTitle,
      createHelpButton('radar_bands', this.scope),
      createHelpButton('cone_of_silence', this.scope),
      createHelpButton('bmd_upper_tier', this.scope),
    );
    this.activeCountEl = document.createElement('span');
    this.activeCountEl.className = 'font-mono-tabular text-[11px] text-emerald-400';
    listHeader.append(listTitleGroup, this.activeCountEl);
    section.append(listHeader);

    const list = document.createElement('div');
    list.className = 'space-y-2';

    if (state.radars.length === 0) {
      const empty = document.createElement('div');
      empty.className =
        'rounded-xl bg-slate-900/55 border border-dashed border-slate-700/60 p-4 text-center text-xs text-slate-400';
      empty.textContent = 'No radars placed. Tap "+ Add Radar" above to drop a site on the map.';
      list.append(empty);
    } else {
      for (const radar of state.radars) {
        list.append(this.buildRadarCard(radar, state));
      }
    }

    section.append(list);
    frag.append(section);
    container.replaceChildren(frag);
    this.patch(state);
  }

  private buildMythVsRealityCard(): HTMLElement {
    const card = document.createElement('div');
    card.id = `${this.scope}-myth-reality-card`;
    card.className = 'rounded-xl bg-slate-900/75 border border-slate-700/50 px-3 py-2 space-y-1.5';

    const topRow = document.createElement('div');
    topRow.className = 'flex items-center justify-between gap-2';
    const title = document.createElement('span');
    title.className = 'text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400';
    title.textContent = 'Myth vs. Reality';
    this.mythSubEl = document.createElement('span');
    this.mythSubEl.className = 'font-mono-tabular text-[10px] text-cyan-300';
    topRow.append(title, this.mythSubEl);

    this.mythHeadlineEl = document.createElement('div');
    this.mythHeadlineEl.id = `${this.scope}-myth-reality-metric`;
    this.mythHeadlineEl.className = 'font-mono-tabular text-sm font-semibold text-slate-100';

    const barTrack = document.createElement('div');
    barTrack.className = 'w-full h-1.5 rounded-full bg-slate-800 overflow-hidden';
    this.mythBarFillEl = document.createElement('div');
    this.mythBarFillEl.className = 'h-full rounded-full bg-emerald-400 transition-all duration-200';
    barTrack.append(this.mythBarFillEl);

    card.append(topRow, this.mythHeadlineEl, barTrack);
    return card;
  }

  private buildLegendStrip(): HTMLElement {
    const strip = document.createElement('div');
    strip.className =
      'flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-slate-900/50 border border-slate-700/35 px-2.5 py-1 text-[10px] text-slate-300';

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

  private buildMslHintBanner(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.id = `${this.scope}-radars-msl-hint`;
    wrap.hidden = true;
    wrap.className =
      'rounded-xl bg-amber-500/12 border border-amber-500/45 p-3 space-y-2';

    const msg = document.createElement('p');
    msg.className = 'text-[11px] leading-relaxed text-amber-200';
    this.mslHintTextEl = msg;

    const btn = document.createElement('button');
    btn.id = `${this.scope}-radars-switch-agl-btn`;
    btn.type = 'button';
    btn.textContent = 'Switch to AGL';
    btn.className =
      'w-full min-h-[40px] rounded-lg text-xs font-semibold bg-amber-500/20 text-amber-100 border border-amber-400/50 hover:bg-amber-500/30 cursor-pointer';
    btn.addEventListener('click', () => {
      this.callbacks.onSwitchToAgl();
    });

    wrap.append(msg, btn);
    this.mslHintWrapEl = wrap;
    return wrap;
  }

  private buildFactionLockBar(state: RadarPanelState): HTMLElement {
    const meta = FACTION_META[state.defenderFaction];
    const bar = document.createElement('div');
    bar.id = `${this.scope}-faction-bar`;
    bar.className =
      'rounded-xl bg-slate-900/75 border border-slate-700/50 px-2.5 py-2 flex items-center justify-between gap-2';

    const left = document.createElement('div');
    left.className = 'flex items-center gap-1.5 min-w-0';

    const badge = document.createElement('span');
    badge.id = `${this.scope}-faction-badge`;
    badge.dataset['faction'] = state.defenderFaction;
    badge.className = `font-mono-tabular text-[10px] font-bold px-2 py-0.5 rounded-md border truncate ${meta.badgeClass}`;
    badge.textContent = meta.iadsLabel;

    left.append(badge, createHelpButton('faction_lock', this.scope));

    const toggleBtn = document.createElement('button');
    toggleBtn.id = `${this.scope}-sandbox-unlock-toggle`;
    toggleBtn.type = 'button';
    toggleBtn.setAttribute('aria-pressed', state.sandboxUnlockFactions ? 'true' : 'false');
    toggleBtn.textContent = state.sandboxUnlockFactions ? 'Sandbox: UNLOCKED' : 'Sandbox: Unlock All';
    toggleBtn.className = state.sandboxUnlockFactions
      ? 'min-h-[34px] px-2.5 rounded-lg text-[10px] font-semibold bg-amber-500/20 text-amber-200 border border-amber-400/55 cursor-pointer shrink-0 transition-colors'
      : 'min-h-[34px] px-2.5 rounded-lg text-[10px] font-medium bg-slate-800/85 text-slate-300 border border-slate-600/50 hover:text-white cursor-pointer shrink-0 transition-colors';
    toggleBtn.addEventListener('click', () => {
      this.callbacks.onToggleSandboxUnlock();
    });

    bar.append(left, toggleBtn);
    return bar;
  }

  private buildAddRadarSection(state: RadarPanelState): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'space-y-2';

    const atCap = state.radars.length >= MAX_RADARS;
    const toggleBtn = document.createElement('button');
    toggleBtn.id = `${this.scope}-add-radar-btn`;
    toggleBtn.type = 'button';
    toggleBtn.disabled = atCap;
    toggleBtn.textContent = atCap
      ? `Max ${MAX_RADARS} Radars Reached`
      : this.pickerOpen
        ? 'Close Preset Picker'
        : '+ Add Radar';
    toggleBtn.className = atCap
      ? 'w-full min-h-[44px] rounded-xl text-xs font-semibold bg-slate-900/50 text-slate-500 border border-slate-700/40 cursor-not-allowed'
      : this.pickerOpen
        ? 'w-full min-h-[44px] rounded-xl text-xs font-semibold bg-slate-800/80 text-slate-200 border border-slate-600/60 hover:bg-slate-700/70 cursor-pointer'
        : 'w-full min-h-[44px] rounded-xl text-xs font-semibold bg-emerald-500/18 text-emerald-200 border border-emerald-500/45 hover:bg-emerald-500/26 cursor-pointer';

    toggleBtn.addEventListener('click', () => {
      this.pickerOpen = !this.pickerOpen;
      const parent = wrap.closest('.tactical-scroll');
      if (parent instanceof HTMLElement && this.latestState) {
        this.renderOrPatch(parent, this.lastHeaderEl, this.latestState, true);
      }
    });

    wrap.append(toggleBtn);

    if (this.pickerOpen && !atCap) {
      const factionMeta = FACTION_META[state.defenderFaction];
      const allowedPresets = getAllowedPresetsForFaction(
        state.defenderFaction,
        state.sandboxUnlockFactions,
      );
      const lockedPresets = getLockedPresetsForFaction(
        state.defenderFaction,
        state.sandboxUnlockFactions,
      );

      const pickerHead = document.createElement('div');
      pickerHead.className = 'flex items-center justify-between px-0.5';
      const pickerLbl = document.createElement('span');
      pickerLbl.className = 'text-[10px] font-semibold uppercase tracking-wider text-slate-400';
      pickerLbl.textContent = state.sandboxUnlockFactions
        ? 'All Presets (Sandbox Unlocked)'
        : `${factionMeta.shortName} & Support Systems`;
      pickerHead.append(pickerLbl, createHelpButton('iaccs_c2', this.scope));
      wrap.append(pickerHead);

      const formatPresetSpec = (preset: (typeof allowedPresets)[number]): string => {
        const bandTag = preset.radarBand.toUpperCase();
        const minAltKm = Math.round((preset.minInterceptAltMeters ?? 0) / 1000);
        const maxAltKm = Math.round(preset.maxCeilingMeters / 1000);
        if (preset.bmdCapable === 'upper_exo') {
          return `${minAltKm}–${maxAltKm}k EXO · ${preset.engagementRangeKm}km`;
        }
        if (preset.bmdCapable === 'upper_endo') {
          return `${minAltKm}–${maxAltKm}k ENDO · ${preset.engagementRangeKm}km`;
        }
        return preset.category === 'c2'
          ? `${preset.datalinkRangeKm ?? 280}km · C2 Relay`
          : preset.category === 'ewr'
            ? `${preset.refRangeKm}km · ${bandTag} Sensor`
            : preset.mountReference === 'msl'
              ? `${preset.refRangeKm}km · ${bandTag} Air`
              : preset.engagementRangeKm > 0 && preset.engagementRangeKm < preset.refRangeKm
                ? `Eng ${preset.engagementRangeKm}k · ${bandTag}`
                : preset.defaultSectorWidthDeg < 360
                  ? `${preset.refRangeKm}km · ${bandTag} ${preset.defaultSectorWidthDeg}°`
                  : `${preset.refRangeKm}km · ${bandTag}-band`;
      };

      const grid = document.createElement('div');
      grid.id = `${this.scope}-add-radar-grid`;
      grid.className = 'grid grid-cols-2 gap-1.5';

      for (const preset of allowedPresets) {
        const itemBtn = document.createElement('button');
        itemBtn.id = `${this.scope}-add-preset-${preset.id}`;
        itemBtn.type = 'button';
        itemBtn.className =
          'min-h-[44px] text-left px-2.5 py-2 rounded-xl bg-slate-900/80 hover:bg-slate-800 border border-slate-700/50 hover:border-cyan-500/55 cursor-pointer transition-colors';

        const nameEl = document.createElement('div');
        nameEl.className = 'text-[11px] font-semibold text-slate-100 truncate';
        nameEl.textContent = preset.shortName;

        const specEl = document.createElement('div');
        specEl.className = 'font-mono-tabular text-[10px] text-slate-400 truncate';
        specEl.textContent = formatPresetSpec(preset);

        itemBtn.append(nameEl, specEl);
        itemBtn.addEventListener('click', () => {
          this.pickerOpen = false;
          this.callbacks.onStartPlaceRadar(preset.id);
        });
        grid.append(itemBtn);
      }

      wrap.append(grid);

      if (lockedPresets.length > 0) {
        const lockedHead = document.createElement('div');
        lockedHead.className =
          'text-[10px] font-semibold uppercase tracking-wider text-slate-500 pt-1 px-0.5';
        lockedHead.textContent = `Locked — Other Factions (${lockedPresets.length})`;
        wrap.append(lockedHead);

        const lockedGrid = document.createElement('div');
        lockedGrid.id = `${this.scope}-locked-radar-grid`;
        lockedGrid.className = 'grid grid-cols-2 gap-1.5';

        for (const preset of lockedPresets) {
          const itemBtn = document.createElement('button');
          itemBtn.id = `${this.scope}-add-preset-${preset.id}`;
          itemBtn.type = 'button';
          itemBtn.disabled = true;
          itemBtn.dataset['factionLocked'] = 'true';
          itemBtn.title = `Blocked under ${factionMeta.iadsLabel} lock — enable Sandbox Unlock to place`;
          itemBtn.className =
            'min-h-[40px] text-left px-2.5 py-1.5 rounded-xl bg-slate-950/60 border border-slate-800/70 opacity-50 cursor-not-allowed';

          const nameEl = document.createElement('div');
          nameEl.className = 'text-[11px] font-medium text-slate-400 truncate';
          nameEl.textContent = `🔒 ${preset.shortName}`;

          const specEl = document.createElement('div');
          specEl.className = 'font-mono-tabular text-[9px] text-slate-500 truncate uppercase';
          specEl.textContent = `${preset.operators.join(' / ')} only`;

          itemBtn.append(nameEl, specEl);
          lockedGrid.append(itemBtn);
        }

        wrap.append(lockedGrid);
      }
    }

    return wrap;
  }

  private buildRadarCard(radar: RadarSite, state: RadarPanelState): HTMLElement {
    const preset = RADAR_PRESETS[radar.presetId];
    const isSelected = radar.id === state.selectedRadarId;

    const card = document.createElement('div');
    card.dataset['radarId'] = radar.id;
    card.className = isSelected
      ? 'rounded-xl bg-slate-900/85 border border-cyan-500/55 overflow-hidden transition-colors'
      : 'rounded-xl bg-slate-900/65 border border-slate-700/40 overflow-hidden transition-colors';

    // Header row: select area + eye toggle
    const headerRow = document.createElement('div');
    headerRow.className = 'flex items-stretch';

    const selectBtn = document.createElement('button');
    selectBtn.type = 'button';
    selectBtn.className =
      'flex-1 min-w-0 text-left px-3 py-2.5 cursor-pointer hover:bg-white/5 transition-colors space-y-1';
    selectBtn.addEventListener('click', () => {
      this.callbacks.onSelectRadar(radar.id);
    });

    const top = document.createElement('div');
    top.className = 'flex items-start justify-between gap-2';

    const nameBlock = document.createElement('div');
    nameBlock.className = 'min-w-0';
    const labelEl = document.createElement('div');
    labelEl.className = 'text-xs font-semibold text-slate-100 truncate';
    const presetEl = document.createElement('div');
    presetEl.className = 'text-[10px] text-slate-400 truncate';
    presetEl.textContent = preset.name;
    nameBlock.append(labelEl, presetEl);

    const rangeEl = document.createElement('span');
    rangeEl.className =
      'font-mono-tabular text-[10px] font-medium text-emerald-300 bg-emerald-500/12 px-1.5 py-0.5 rounded-md shrink-0';
    top.append(nameBlock, rangeEl);

    const meta = document.createElement('div');
    meta.className =
      'flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] font-mono-tabular text-slate-400';

    const coords = document.createElement('span');
    coords.textContent = `${formatCoord(radar.position.lat, 'N', 'S')} ${formatCoord(radar.position.lng, 'E', 'W')}`;
    const elevEl = document.createElement('span');
    const tagsEl = document.createElement('span');
    meta.append(coords, elevEl, tagsEl);

    selectBtn.append(top, meta);

    const eyeBtn = document.createElement('button');
    eyeBtn.id = `${this.scope}-radar-eye-${radar.id}`;
    eyeBtn.type = 'button';
    eyeBtn.setAttribute('aria-label', radar.enabled ? `Hide ${radar.label}` : `Show ${radar.label}`);
    eyeBtn.title = radar.enabled ? 'Disable radar' : 'Enable radar';
    eyeBtn.className =
      'w-11 shrink-0 flex items-center justify-center border-l panel-divider cursor-pointer hover:bg-white/8 transition-colors';
    const radarId = radar.id;
    eyeBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      const live = this.getLatestRadar(radarId);
      if (!live) return;
      this.callbacks.onUpdateRadar(radarId, { enabled: !live.enabled }, 'full');
    });

    headerRow.append(selectBtn, eyeBtn);
    card.append(headerRow);

    this.cardRefs.set(radar.id, { labelEl, rangeEl, elevEl, eyeBtn, tagsEl });

    if (isSelected) {
      card.append(this.buildInlineEditor(radar));
    }

    return card;
  }

  private buildInlineEditor(radar: RadarSite): HTMLElement {
    const editor = document.createElement('div');
    editor.id = `${this.scope}-radar-editor`;
    editor.className = 'border-t panel-divider bg-black/25 p-3 space-y-3';

    // Rename input
    const nameRow = document.createElement('div');
    nameRow.className = 'space-y-1';
    const nameLabel = document.createElement('label');
    nameLabel.htmlFor = `${this.scope}-radar-name-input`;
    nameLabel.className = 'text-[10px] font-semibold uppercase tracking-wider text-slate-400';
    nameLabel.textContent = 'Site Name';
    const nameInput = document.createElement('input');
    nameInput.id = `${this.scope}-radar-name-input`;
    nameInput.type = 'text';
    nameInput.maxLength = MAX_RADAR_LABEL_LEN;
    nameInput.value = radar.label;
    nameInput.className =
      'w-full min-h-[38px] px-2.5 rounded-lg bg-slate-950/70 border border-slate-700/60 text-xs text-slate-100 focus:outline-none focus:border-cyan-500/60';
    nameInput.addEventListener('change', () => {
      this.callbacks.onUpdateRadar(radar.id, { label: nameInput.value }, 'full');
    });
    nameRow.append(nameLabel, nameInput);
    editor.append(nameRow);

    // Quick actions row: Center, Reposition on Map, Delete
    const actionsRow = document.createElement('div');
    actionsRow.className = 'grid grid-cols-3 gap-1.5';

    const centerBtn = document.createElement('button');
    centerBtn.id = `${this.scope}-radar-center-btn`;
    centerBtn.type = 'button';
    centerBtn.textContent = 'Center';
    centerBtn.className =
      'min-h-[38px] rounded-lg text-[11px] font-medium bg-slate-800/80 text-slate-200 border border-slate-600/45 hover:bg-slate-700/70 cursor-pointer';
    centerBtn.addEventListener('click', () => {
      this.callbacks.onCenterRadar(radar.id);
    });

    const repoBtn = document.createElement('button');
    repoBtn.id = `${this.scope}-radar-reposition-btn`;
    repoBtn.type = 'button';
    repoBtn.textContent = 'Reposition';
    repoBtn.className =
      'min-h-[38px] rounded-lg text-[11px] font-medium bg-cyan-500/14 text-cyan-200 border border-cyan-500/40 hover:bg-cyan-500/24 cursor-pointer';
    repoBtn.addEventListener('click', () => {
      this.callbacks.onStartReposition(radar.id);
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.id = `${this.scope}-radar-delete-btn`;
    deleteBtn.type = 'button';
    deleteBtn.textContent = 'Delete';
    deleteBtn.className =
      'min-h-[38px] rounded-lg text-[11px] font-medium bg-red-500/14 text-red-300 border border-red-500/40 hover:bg-red-500/24 cursor-pointer';
    deleteBtn.addEventListener('click', () => {
      this.callbacks.onDeleteRadar(radar.id);
    });

    actionsRow.append(centerBtn, repoBtn, deleteBtn);
    editor.append(actionsRow);

    // S-400 40V6M 40 m Mast Toggle
    let mastBtn: HTMLButtonElement | null = null;
    if (RADAR_PRESETS[radar.presetId].supports40V6MMast) {
      const radarId = radar.id;
      mastBtn = document.createElement('button');
      mastBtn.id = `${this.scope}-radar-mast-toggle`;
      mastBtn.type = 'button';
      mastBtn.addEventListener('click', () => {
        const live = this.getLatestRadar(radarId);
        if (!live) return;
        this.callbacks.onUpdateRadar(
          radarId,
          { mastExtended40V6M: !live.mastExtended40V6M },
          'full',
        );
      });
      editor.append(mastBtn);
    }

    // Skynet-style EMCON Ambush Mode Toggle (ground SAMs only)
    let emconBtn: HTMLButtonElement | null = null;
    const cat = RADAR_PRESETS[radar.presetId].category;
    if (cat !== 'airborne' && cat !== 'ewr' && cat !== 'c2') {
      const radarId = radar.id;
      emconBtn = document.createElement('button');
      emconBtn.id = `${this.scope}-radar-emcon-toggle`;
      emconBtn.type = 'button';
      emconBtn.addEventListener('click', () => {
        const live = this.getLatestRadar(radarId);
        if (!live) return;
        this.callbacks.onUpdateRadar(
          radarId,
          { emconMode: live.emconMode === 'ambush' ? 'always_on' : 'ambush' },
          'full',
        );
      });
      const emconRow = document.createElement('div');
      emconRow.className = 'flex items-center gap-1.5';
      emconBtn.className = 'flex-1';
      emconRow.append(emconBtn, createHelpButton('emcon_ambush', this.scope));
      editor.append(emconRow);
    }

    // AWACS cruise altitude editor (6,000–12,000 m MSL)
    let awacsValue: HTMLElement | null = null;
    let awacsSlider: HTMLInputElement | null = null;
    if (radar.presetId === 'awacs') {
      const awacsWrap = document.createElement('div');
      awacsWrap.className = 'space-y-1';
      const head = document.createElement('div');
      head.className = 'flex items-baseline justify-between';
      const lbl = document.createElement('label');
      lbl.htmlFor = `${this.scope}-awacs-alt-slider`;
      lbl.className = 'text-[10px] font-semibold uppercase tracking-wider text-slate-400';
      lbl.textContent = 'Cruise Altitude (MSL)';
      awacsValue = document.createElement('span');
      awacsValue.className = 'font-mono-tabular text-xs font-semibold text-amber-300';
      head.append(lbl, awacsValue);

      awacsSlider = document.createElement('input');
      awacsSlider.id = `${this.scope}-awacs-alt-slider`;
      awacsSlider.type = 'range';
      awacsSlider.min = String(MIN_AWACS_ALT_M);
      awacsSlider.max = String(MAX_AWACS_ALT_M);
      awacsSlider.step = '250';
      awacsSlider.className = 'tactical-slider';
      awacsSlider.addEventListener('input', () => {
        const val = Number(awacsSlider?.value ?? 9000);
        this.emitThrottledSlider(radar.id, { mountHeightMeters: val }, true);
      });
      awacsSlider.addEventListener('change', () => {
        const val = Number(awacsSlider?.value ?? 9000);
        this.callbacks.onUpdateRadar(radar.id, { mountHeightMeters: val }, 'full', true);
      });
      awacsWrap.append(head, awacsSlider);
      editor.append(awacsWrap);
    }

    // Custom Radar full parameter editor
    let customRangeValue: HTMLElement | null = null;
    let customRangeSlider: HTMLInputElement | null = null;
    let customMountValue: HTMLElement | null = null;
    let customMountSlider: HTMLInputElement | null = null;
    if (radar.presetId === 'custom') {
      const rangeWrap = document.createElement('div');
      rangeWrap.className = 'space-y-1';
      const rHead = document.createElement('div');
      rHead.className = 'flex items-baseline justify-between';
      const rLbl = document.createElement('label');
      rLbl.htmlFor = `${this.scope}-custom-range-slider`;
      rLbl.className = 'text-[10px] font-semibold uppercase tracking-wider text-slate-400';
      rLbl.textContent = 'Reference Range (1 m²)';
      customRangeValue = document.createElement('span');
      customRangeValue.className = 'font-mono-tabular text-xs font-semibold text-emerald-300';
      rHead.append(rLbl, customRangeValue);

      customRangeSlider = document.createElement('input');
      customRangeSlider.id = `${this.scope}-custom-range-slider`;
      customRangeSlider.type = 'range';
      customRangeSlider.min = String(MIN_CUSTOM_RANGE_KM);
      customRangeSlider.max = String(MAX_CUSTOM_RANGE_KM);
      customRangeSlider.step = '5';
      customRangeSlider.className = 'tactical-slider';
      customRangeSlider.addEventListener('input', () => {
        this.emitThrottledSlider(
          radar.id,
          { refRangeKm: Number(customRangeSlider?.value ?? 150) },
          true,
        );
      });
      customRangeSlider.addEventListener('change', () => {
        this.callbacks.onUpdateRadar(
          radar.id,
          { refRangeKm: Number(customRangeSlider?.value ?? 150) },
          'full',
          true,
        );
      });
      rangeWrap.append(rHead, customRangeSlider);

      // Ground AGL vs Airborne MSL mount toggle
      const mountModeRow = document.createElement('div');
      mountModeRow.className = 'grid grid-cols-2 gap-1 bg-black/30 p-1 rounded-lg border border-slate-700/40';
      const aglMode = document.createElement('button');
      aglMode.id = `${this.scope}-custom-mount-agl`;
      aglMode.type = 'button';
      aglMode.textContent = 'Ground AGL';
      aglMode.className =
        radar.mountReference === 'agl'
          ? 'min-h-[36px] rounded-md text-[11px] font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-500/45 cursor-pointer'
          : 'min-h-[36px] rounded-md text-[11px] text-slate-400 cursor-pointer';
      aglMode.addEventListener('click', () => {
        this.callbacks.onUpdateRadar(radar.id, { mountReference: 'agl' }, 'full');
      });
      const mslMode = document.createElement('button');
      mslMode.id = `${this.scope}-custom-mount-msl`;
      mslMode.type = 'button';
      mslMode.textContent = 'Airborne MSL';
      mslMode.className =
        radar.mountReference === 'msl'
          ? 'min-h-[36px] rounded-md text-[11px] font-semibold bg-amber-500/20 text-amber-200 border border-amber-500/45 cursor-pointer'
          : 'min-h-[36px] rounded-md text-[11px] text-slate-400 cursor-pointer';
      mslMode.addEventListener('click', () => {
        this.callbacks.onUpdateRadar(radar.id, { mountReference: 'msl' }, 'full');
      });
      mountModeRow.append(aglMode, mslMode);

      const mountWrap = document.createElement('div');
      mountWrap.className = 'space-y-1';
      const mHead = document.createElement('div');
      mHead.className = 'flex items-baseline justify-between';
      const mLbl = document.createElement('label');
      mLbl.htmlFor = `${this.scope}-custom-mount-slider`;
      mLbl.className = 'text-[10px] font-semibold uppercase tracking-wider text-slate-400';
      mLbl.textContent = radar.mountReference === 'msl' ? 'Altitude (MSL)' : 'Mast Height (AGL)';
      customMountValue = document.createElement('span');
      customMountValue.className = 'font-mono-tabular text-xs font-semibold text-cyan-300';
      mHead.append(mLbl, customMountValue);

      customMountSlider = document.createElement('input');
      customMountSlider.id = `${this.scope}-custom-mount-slider`;
      customMountSlider.type = 'range';
      customMountSlider.min =
        radar.mountReference === 'msl' ? String(MIN_CUSTOM_MSL_M) : String(MIN_CUSTOM_AGL_M);
      customMountSlider.max =
        radar.mountReference === 'msl' ? String(MAX_CUSTOM_MSL_M) : String(MAX_CUSTOM_AGL_M);
      customMountSlider.step = radar.mountReference === 'msl' ? '250' : '2';
      customMountSlider.className = 'tactical-slider';
      const radarId = radar.id;
      customMountSlider.addEventListener('input', () => {
        const fallback = this.getLatestRadar(radarId)?.mountHeightMeters ?? 12;
        this.emitThrottledSlider(
          radarId,
          { mountHeightMeters: Number(customMountSlider?.value ?? fallback) },
          true,
        );
      });
      customMountSlider.addEventListener('change', () => {
        const fallback = this.getLatestRadar(radarId)?.mountHeightMeters ?? 12;
        this.callbacks.onUpdateRadar(
          radarId,
          { mountHeightMeters: Number(customMountSlider?.value ?? fallback) },
          'full',
          true,
        );
      });
      mountWrap.append(mHead, customMountSlider);

      editor.append(rangeWrap, mountModeRow, mountWrap);
    }

    // Directional Sector Controls (available on ground & custom radars)
    let sectorBtn: HTMLButtonElement | null = null;
    let azValue: HTMLElement | null = null;
    let azSlider: HTMLInputElement | null = null;
    let bwValue: HTMLElement | null = null;
    let bwSlider: HTMLInputElement | null = null;

    if (radar.presetId !== 'awacs') {
      const radarId = radar.id;
      const sectorWrap = document.createElement('div');
      sectorWrap.className = 'space-y-2 pt-1 border-t panel-divider';

      const sectorRow = document.createElement('div');
      sectorRow.className = 'flex items-center gap-1.5';
      sectorBtn = document.createElement('button');
      sectorBtn.id = `${this.scope}-radar-sector-toggle`;
      sectorBtn.type = 'button';
      sectorBtn.addEventListener('click', () => {
        const live = this.getLatestRadar(radarId);
        if (!live) return;
        this.callbacks.onUpdateRadar(
          radarId,
          {
            sectorEnabled: !live.sectorEnabled,
            sectorWidthDeg: !live.sectorEnabled ? 120 : 360,
          },
          'full',
        );
      });
      sectorRow.append(sectorBtn, createHelpButton('radar_sectors', this.scope));
      sectorWrap.append(sectorRow);

      if (radar.sectorEnabled) {
        const azHead = document.createElement('div');
        azHead.className = 'flex items-baseline justify-between';
        const azLbl = document.createElement('label');
        azLbl.htmlFor = `${this.scope}-radar-azimuth-slider`;
        azLbl.className = 'text-[10px] font-semibold uppercase tracking-wider text-slate-400';
        azLbl.textContent = 'Sector Azimuth';
        azValue = document.createElement('span');
        azValue.className = 'font-mono-tabular text-xs font-semibold text-cyan-300';
        azHead.append(azLbl, azValue);

        azSlider = document.createElement('input');
        azSlider.id = `${this.scope}-radar-azimuth-slider`;
        azSlider.type = 'range';
        azSlider.min = '0';
        azSlider.max = '359';
        azSlider.step = '1';
        azSlider.className = 'tactical-slider';
        azSlider.addEventListener('input', () => {
          this.emitThrottledSlider(
            radar.id,
            { sectorAzimuthDeg: Number(azSlider?.value ?? 0) },
            true,
          );
        });
        azSlider.addEventListener('change', () => {
          this.callbacks.onUpdateRadar(
            radar.id,
            { sectorAzimuthDeg: Number(azSlider?.value ?? 0) },
            'full',
            true,
          );
        });

        const bwHead = document.createElement('div');
        bwHead.className = 'flex items-baseline justify-between';
        const bwLbl = document.createElement('label');
        bwLbl.htmlFor = `${this.scope}-radar-beamwidth-slider`;
        bwLbl.className = 'text-[10px] font-semibold uppercase tracking-wider text-slate-400';
        bwLbl.textContent = 'Beamwidth';
        bwValue = document.createElement('span');
        bwValue.className = 'font-mono-tabular text-xs font-semibold text-cyan-300';
        bwHead.append(bwLbl, bwValue);

        bwSlider = document.createElement('input');
        bwSlider.id = `${this.scope}-radar-beamwidth-slider`;
        bwSlider.type = 'range';
        bwSlider.min = String(MIN_SECTOR_WIDTH_DEG);
        bwSlider.max = String(MAX_SECTOR_WIDTH_DEG);
        bwSlider.step = '5';
        bwSlider.className = 'tactical-slider';
        bwSlider.addEventListener('input', () => {
          this.emitThrottledSlider(
            radar.id,
            { sectorWidthDeg: Number(bwSlider?.value ?? 120) },
            true,
          );
        });
        bwSlider.addEventListener('change', () => {
          this.callbacks.onUpdateRadar(
            radar.id,
            { sectorWidthDeg: Number(bwSlider?.value ?? 120) },
            'full',
            true,
          );
        });

        sectorWrap.append(azHead, azSlider, bwHead, bwSlider);
      }

      editor.append(sectorWrap);
    }

    this.editorRefs = {
      radarId: radar.id,
      presetId: radar.presetId,
      sectorEnabled: radar.sectorEnabled,
      mountReference: radar.mountReference,
      nameInput,
      mastBtn,
      emconBtn,
      sectorBtn,
      azValue,
      azSlider,
      bwValue,
      bwSlider,
      awacsValue,
      awacsSlider,
      customRangeValue,
      customRangeSlider,
      customMountValue,
      customMountSlider,
    };

    return editor;
  }

  private sliderFlushTimer: ReturnType<typeof setTimeout> | null = null;

  private emitThrottledSlider(
    radarId: string,
    patch: RadarPatch,
    skipPreviewRebuild: boolean,
  ): void {
    const now = performance.now();
    const elapsed = now - this.lastSliderEmitMs;
    if (elapsed >= 80) {
      if (this.sliderFlushTimer !== null) {
        clearTimeout(this.sliderFlushTimer);
        this.sliderFlushTimer = null;
      }
      this.lastSliderEmitMs = now;
      this.callbacks.onUpdateRadar(radarId, patch, 'preview', skipPreviewRebuild);
      return;
    }

    if (this.sliderFlushTimer !== null) {
      clearTimeout(this.sliderFlushTimer);
    }
    this.sliderFlushTimer = setTimeout(() => {
      this.sliderFlushTimer = null;
      this.lastSliderEmitMs = performance.now();
      this.callbacks.onUpdateRadar(radarId, patch, 'preview', skipPreviewRebuild);
    }, Math.max(10, 80 - elapsed));
  }

  private patch(state: RadarPanelState): void {
    this.latestState = state;
    const { radars, target, stats } = state;

    if (this.mythHeadlineEl && this.mythBarFillEl && this.mythSubEl) {
      if (stats) {
        this.mythHeadlineEl.textContent = `${stats.coverageAreaKm2.toLocaleString()} km² · ${stats.coverageVsBrochurePct.toFixed(1)}% of brochure`;
        this.mythBarFillEl.style.width = `${Math.min(100, Math.max(stats.coverageAreaKm2 > 0 ? 1.5 : 0, stats.coverageVsBrochurePct))}%`;
        this.mythBarFillEl.className =
          stats.coverageVsBrochurePct < 15
            ? 'h-full rounded-full bg-amber-400 transition-all duration-200'
            : 'h-full rounded-full bg-emerald-400 transition-all duration-200';
        this.mythSubEl.textContent = `vs ${stats.brochureAreaKm2.toLocaleString()} km² flat`;
      } else {
        this.mythHeadlineEl.textContent = 'Computing terrain ratio…';
        this.mythBarFillEl.style.width = '0%';
        this.mythSubEl.textContent = '—';
      }
    }

    if (this.mslHintWrapEl && this.mslHintTextEl) {
      const hint = evaluateUndergroundMslHint(target, radars, stats);
      this.mslHintWrapEl.hidden = !hint.triggered;
      if (hint.triggered) {
        const elevSuffix =
          hint.minSiteGroundElevM !== null
            ? ` (sites ≥ ${hint.minSiteGroundElevM.toLocaleString()} m)`
            : '';
        this.mslHintTextEl.textContent = `Target MSL (${hint.targetAltitudeMsl.toLocaleString()} m) is below local terrain elevation${elevSuffix} — switch to AGL for terrain-following flight.`;
      }
    }

    if (this.activeCountEl) {
      const activeCount = radars.filter((r) => r.enabled).length;
      this.activeCountEl.textContent = `${activeCount}/${radars.length} ACTIVE`;
    }

    for (const radar of radars) {
      const ref = this.cardRefs.get(radar.id);
      if (!ref) continue;
      const effRangeKm = Math.round(
        effectiveStaticRadarRangeKm(
          radar,
          target,
          state.atmosphere ?? 'standard',
          state.threat,
        ),
      );
      const groundElev = stats?.siteGroundElevationsM[radar.id];
      const cat = RADAR_PRESETS[radar.presetId].category;
      const isEwr = cat === 'ewr';
      const isC2 = cat === 'c2';

      ref.labelEl.textContent = radar.label;
      ref.labelEl.className = radar.enabled
        ? 'text-xs font-semibold text-slate-100 truncate'
        : 'text-xs font-medium text-slate-500 line-through truncate';
      ref.rangeEl.textContent = isC2
        ? `${radar.datalinkRangeKm ?? 280} km C2 Link`
        : isEwr
          ? `${effRangeKm} km EWR`
          : radar.engagementRangeKm > 0 && radar.engagementRangeKm < radar.refRangeKm
            ? `Eng ${radar.engagementRangeKm} · Search ${effRangeKm} km`
            : `${effRangeKm} km eff`;
      ref.elevEl.className = isC2
        ? 'text-indigo-300'
        : radar.mountReference === 'msl'
          ? 'text-amber-300'
          : isEwr
            ? 'text-violet-300'
            : 'text-emerald-300';
      ref.elevEl.textContent = isC2
        ? 'IACCS NODE'
        : radar.mountReference === 'msl'
          ? `${radar.mountHeightMeters.toLocaleString()}m MSL`
          : groundElev !== undefined
            ? `${groundElev.toLocaleString()}m DEM`
            : 'DEM …';

      const factionAllowed = isPresetAllowedForFaction(
        radar.presetId,
        state.defenderFaction,
        state.sandboxUnlockFactions,
      );
      const lockedOutOfFaction = !radar.enabled && !factionAllowed;

      ref.eyeBtn.innerHTML = eyeSvg(radar.enabled);
      ref.eyeBtn.disabled = lockedOutOfFaction;
      ref.eyeBtn.title = lockedOutOfFaction
        ? `Out of faction for ${FACTION_META[state.defenderFaction].iadsLabel} — enable Sandbox Unlock to re-enable`
        : radar.enabled
          ? 'Disable radar'
          : 'Enable radar';
      ref.eyeBtn.setAttribute('aria-pressed', radar.enabled ? 'true' : 'false');
      ref.eyeBtn.className = lockedOutOfFaction
        ? 'w-11 shrink-0 flex items-center justify-center border-l panel-divider cursor-not-allowed text-rose-400/50 opacity-60'
        : radar.enabled
          ? 'w-11 shrink-0 flex items-center justify-center border-l panel-divider cursor-pointer text-emerald-400 hover:bg-white/8 transition-colors'
          : 'w-11 shrink-0 flex items-center justify-center border-l panel-divider cursor-pointer text-slate-500 hover:text-slate-300 hover:bg-white/8 transition-colors';

      const tags: string[] = isC2
        ? ['C2 RELAY']
        : [radar.radarBand === 'vhf' ? 'VHF' : `${radar.radarBand.toUpperCase()}-Band`];
      const presetObj = RADAR_PRESETS[radar.presetId];
      const minAltKm = Math.round((radar.minInterceptAltMeters ?? presetObj.minInterceptAltMeters ?? 0) / 1000);
      const maxAltKm = Math.round(presetObj.maxCeilingMeters / 1000);
      if (presetObj.bmdCapable === 'upper_exo') {
        tags.push(`EXO ${minAltKm}–${maxAltKm}km`);
      } else if (presetObj.bmdCapable === 'upper_endo') {
        tags.push(`ENDO ${minAltKm}–${maxAltKm}km`);
      } else if (presetObj.bmdCapable === 'terminal') {
        tags.push('BMD TERM');
      }
      if (!factionAllowed) {
        tags.push('OUT OF FACTION');
      }
      if (radar.emconMode === 'ambush' && !isEwr && !isC2 && radar.presetId !== 'awacs') {
        tags.push('AMBUSH');
      }
      if (radar.mastExtended40V6M) tags.push('40V6M 40m');
      if (radar.sectorEnabled && radar.sectorWidthDeg < 360) {
        tags.push(`${radar.sectorWidthDeg}° @ ${radar.sectorAzimuthDeg}°`);
      }
      ref.tagsEl.textContent = tags.join(' · ');
      ref.tagsEl.className = !factionAllowed
        ? 'text-rose-300 font-semibold'
        : isC2
          ? 'text-indigo-300'
          : isEwr
            ? 'text-violet-300'
            : radar.emconMode === 'ambush'
              ? 'text-fuchsia-300'
              : radar.mastExtended40V6M
                ? 'text-amber-300'
                : 'text-cyan-300';
    }

    if (this.editorRefs) {
      const selected = radars.find((r) => r.id === this.editorRefs?.radarId);
      if (selected) {
        const er = this.editorRefs;
        if (document.activeElement !== er.nameInput && er.nameInput.value !== selected.label) {
          er.nameInput.value = selected.label;
        }
        if (er.mastBtn) {
          er.mastBtn.setAttribute('aria-pressed', selected.mastExtended40V6M ? 'true' : 'false');
          er.mastBtn.textContent = selected.mastExtended40V6M
            ? '40V6M Mast: Extended (40 m)'
            : '40V6M Mast: Stowed (8 m)';
          er.mastBtn.className = selected.mastExtended40V6M
            ? 'w-full min-h-[42px] rounded-xl text-xs font-semibold bg-amber-500/20 text-amber-200 border border-amber-400/50 cursor-pointer'
            : 'w-full min-h-[42px] rounded-xl text-xs font-medium bg-slate-800/75 text-slate-300 border border-slate-600/45 hover:border-amber-400/40 cursor-pointer';
        }
        if (er.emconBtn) {
          const isAmbush = selected.emconMode === 'ambush';
          er.emconBtn.setAttribute('aria-pressed', isAmbush ? 'true' : 'false');
          er.emconBtn.textContent = isAmbush
            ? 'EMCON: AMBUSH (RF-Silent > 65%)'
            : 'EMCON: Always-On';
          er.emconBtn.className = isAmbush
            ? 'flex-1 min-w-0 min-h-[42px] px-2 rounded-xl text-xs font-semibold bg-fuchsia-500/20 text-fuchsia-200 border border-fuchsia-400/50 cursor-pointer truncate'
            : 'flex-1 min-w-0 min-h-[42px] px-2 rounded-xl text-xs font-medium bg-slate-800/75 text-slate-300 border border-slate-600/45 hover:border-fuchsia-400/40 cursor-pointer truncate';
        }
        if (er.sectorBtn) {
          er.sectorBtn.setAttribute('aria-pressed', selected.sectorEnabled ? 'true' : 'false');
          er.sectorBtn.textContent = selected.sectorEnabled
            ? `Mode: Directional Sector (${selected.sectorWidthDeg}°)`
            : 'Mode: 360° Omni';
          er.sectorBtn.className = selected.sectorEnabled
            ? 'flex-1 min-w-0 min-h-[40px] px-2 rounded-xl text-xs font-semibold bg-cyan-500/18 text-cyan-200 border border-cyan-500/45 cursor-pointer truncate'
            : 'flex-1 min-w-0 min-h-[40px] px-2 rounded-xl text-xs font-medium bg-slate-800/75 text-slate-300 border border-slate-600/45 hover:border-cyan-500/40 cursor-pointer truncate';
        }
        if (er.azValue && er.azSlider) {
          er.azValue.textContent = `${selected.sectorAzimuthDeg}°`;
          if (er.azSlider.value !== String(selected.sectorAzimuthDeg)) {
            er.azSlider.value = String(selected.sectorAzimuthDeg);
          }
        }
        if (er.bwValue && er.bwSlider) {
          er.bwValue.textContent = `${selected.sectorWidthDeg}°`;
          if (er.bwSlider.value !== String(selected.sectorWidthDeg)) {
            er.bwSlider.value = String(selected.sectorWidthDeg);
          }
        }
        if (er.awacsValue && er.awacsSlider) {
          er.awacsValue.textContent = `${selected.mountHeightMeters.toLocaleString()} m MSL`;
          if (er.awacsSlider.value !== String(selected.mountHeightMeters)) {
            er.awacsSlider.value = String(selected.mountHeightMeters);
          }
        }
        if (er.customRangeValue && er.customRangeSlider) {
          er.customRangeValue.textContent = `${selected.refRangeKm} km`;
          if (er.customRangeSlider.value !== String(selected.refRangeKm)) {
            er.customRangeSlider.value = String(selected.refRangeKm);
          }
        }
        if (er.customMountValue && er.customMountSlider) {
          er.customMountValue.textContent = `${selected.mountHeightMeters.toLocaleString()} m ${selected.mountReference.toUpperCase()}`;
          if (er.customMountSlider.value !== String(selected.mountHeightMeters)) {
            er.customMountSlider.value = String(selected.mountHeightMeters);
          }
        }
      }
    }
  }
}
