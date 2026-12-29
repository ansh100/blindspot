import { THREAT_PRESET_LIST, THREAT_PRESETS } from '../data';
import { interpolateSampleAtProgress, interpolateSampleAtTime } from '../map/pathLayer';
import {
  getActiveAxisWaypoints,
  isMultiPayloadSalvoActive,
  MAX_ATTACK_AXES,
  type PlaybackSpeed,
  type ScenarioState,
} from '../state/store';
import type { SalvoPlaybackConfig, ThreatPresetId } from '../types';
import { createHelpButton } from './helpPopover';

export interface AttackPanelCallbacks {
  readonly onSelectThreat: (threatId: ThreatPresetId) => void;
  readonly onTogglePlay: () => void;
  readonly onRestart: () => void;
  readonly onSetSpeed: (speed: PlaybackSpeed) => void;
  readonly onScrub: (progress01: number) => void;
  readonly onStartPlotRoute: () => void;
  readonly onResetRoute: () => void;
  readonly onClearRoute: () => void;
  readonly onToggleProfile: () => void;
  readonly onSelectAxis: (axisId: string) => void;
  readonly onAddAxis: () => void;
  readonly onRemoveAxis: (axisId: string) => void;
  readonly onQuickPincer: (axisCount: 2 | 3) => void;
  readonly onUpdateSalvoConfig: (patch: Partial<SalvoPlaybackConfig>) => void;
}

const SPEEDS: readonly PlaybackSpeed[] = [1, 10, 30];

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0s';
  const total = Math.round(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return mins > 0 ? `${mins}m ${String(rem).padStart(2, '0')}s` : `${rem}s`;
}

/**
 * Attack Vector Planner tab rendered cleanly on both desktop drawer and mobile bottom sheet.
 * Uses in-place DOM patching so 60fps animation scrubbing never rebuilds controls or drops drag focus.
 */
export class AttackPanel {
  private readonly scope: 'desktop' | 'mobile';
  private readonly callbacks: AttackPanelCallbacks;
  private mounted = false;

  private verdictCardEl: HTMLElement | null = null;
  private verdictBadgeEl: HTMLElement | null = null;
  private verdictSummaryEl: HTMLElement | null = null;
  private exposureValEl: HTMLElement | null = null;
  private lockValEl: HTMLElement | null = null;
  private firstDetectValEl: HTMLElement | null = null;
  private batteryValEl: HTMLElement | null = null;

  private playBtnEl: HTMLButtonElement | null = null;
  private speedBtns = new Map<PlaybackSpeed, HTMLButtonElement>();
  private scrubSliderEl: HTMLInputElement | null = null;
  private cursorStatusEl: HTMLElement | null = null;
  private cursorTelemetryEl: HTMLElement | null = null;

  private threatBtns = new Map<ThreatPresetId, HTMLButtonElement>();
  private routeMetaEl: HTMLElement | null = null;
  private plotBtnEl: HTMLButtonElement | null = null;
  private profileBtnEl: HTMLButtonElement | null = null;
  private axisListEl: HTMLElement | null = null;
  private addAxisBtnEl: HTMLButtonElement | null = null;
  private lastAxesKey = '';
  private salvoPayloadsValEl: HTMLElement | null = null;
  private salvoDecoysValEl: HTMLElement | null = null;
  private salvoTightBtnEl: HTMLButtonElement | null = null;
  private salvoStaggerBtnEl: HTMLButtonElement | null = null;
  private salvoTelemetryEl: HTMLElement | null = null;
  private latestSalvoConfig: SalvoPlaybackConfig = {
    payloadCount: 1,
    decoyCount: 0,
    spacingMode: 'tight_3s',
  };

  constructor(scope: 'desktop' | 'mobile', callbacks: AttackPanelCallbacks) {
    this.scope = scope;
    this.callbacks = callbacks;
  }

  resetMount(): void {
    this.mounted = false;
  }

  renderOrPatch(
    container: HTMLElement,
    headerEl: HTMLElement | null,
    state: ScenarioState,
    forceRebuild = false,
  ): void {
    if (this.mounted && !forceRebuild && this.verdictBadgeEl) {
      this.patch(state);
      return;
    }

    this.mounted = true;
    this.speedBtns.clear();
    this.threatBtns.clear();

    const frag = document.createDocumentFragment();
    if (headerEl) {
      frag.append(headerEl);
    }

    const section = document.createElement('section');
    section.className = 'space-y-3';

    // 1. Tactical Verdict Banner
    const verdictCard = document.createElement('div');
    verdictCard.id = `${this.scope}-verdict-card`;
    verdictCard.className = 'rounded-xl bg-slate-900/80 border border-slate-700/50 p-3 space-y-2';

    const verdictTop = document.createElement('div');
    verdictTop.className = 'flex items-center justify-between gap-2';
    const verdictTitle = document.createElement('span');
    verdictTitle.className = 'text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400';
    verdictTitle.textContent = 'Intercept Verdict';

    this.verdictBadgeEl = document.createElement('span');
    this.verdictBadgeEl.id = `${this.scope}-verdict-badge`;
    this.verdictBadgeEl.className =
      'font-mono-tabular text-[10px] font-semibold px-2 py-0.5 rounded-md border';
    verdictTop.append(verdictTitle, this.verdictBadgeEl);

    this.verdictSummaryEl = document.createElement('p');
    this.verdictSummaryEl.id = `${this.scope}-verdict-summary`;
    this.verdictSummaryEl.className = 'text-[11px] leading-relaxed text-slate-300';

    const metricsGrid = document.createElement('div');
    metricsGrid.className = 'grid grid-cols-2 gap-1.5 pt-0.5';

    const makeMetric = (label: string): { readonly box: HTMLElement; readonly val: HTMLElement } => {
      const box = document.createElement('div');
      box.className = 'rounded-lg bg-black/30 border border-slate-700/35 px-2.5 py-1.5';
      const l = document.createElement('div');
      l.className = 'text-[9px] uppercase tracking-wider text-slate-400';
      l.textContent = label;
      const val = document.createElement('div');
      val.className = 'font-mono-tabular text-[11px] font-semibold text-slate-100 truncate mt-0.5';
      val.textContent = '—';
      box.append(l, val);
      return { box, val };
    };

    const mExp = makeMetric('Exposure Time');
    const mLock = makeMetric('Longest Lock');
    const mFirst = makeMetric('1st Detection');
    const mBat = makeMetric('Locking Battery');
    this.exposureValEl = mExp.val;
    this.lockValEl = mLock.val;
    this.firstDetectValEl = mFirst.val;
    this.batteryValEl = mBat.val;
    metricsGrid.append(mExp.box, mLock.box, mFirst.box, mBat.box);

    verdictCard.append(verdictTop, this.verdictSummaryEl, metricsGrid);
    this.verdictCardEl = verdictCard;

    // 2. Playback & Live Scrubbing Controls
    const playBox = document.createElement('div');
    playBox.className = 'rounded-xl bg-slate-900/70 border border-slate-700/45 p-3 space-y-2.5';

    const playRow = document.createElement('div');
    playRow.className = 'flex items-center gap-1.5';

    this.playBtnEl = document.createElement('button');
    this.playBtnEl.id = `${this.scope}-attack-play-btn`;
    this.playBtnEl.type = 'button';
    this.playBtnEl.className =
      'flex-1 min-h-[42px] rounded-xl text-xs font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-500/45 hover:bg-emerald-500/30 cursor-pointer';
    this.playBtnEl.addEventListener('click', () => {
      this.callbacks.onTogglePlay();
    });

    const restartBtn = document.createElement('button');
    restartBtn.id = `${this.scope}-attack-restart-btn`;
    restartBtn.type = 'button';
    restartBtn.textContent = 'Restart';
    restartBtn.className =
      'min-h-[42px] px-3 rounded-xl text-[11px] font-medium bg-slate-800/80 text-slate-200 border border-slate-600/45 hover:bg-slate-700/80 cursor-pointer';
    restartBtn.addEventListener('click', () => {
      this.callbacks.onRestart();
    });

    playRow.append(this.playBtnEl, restartBtn);

    // Speed buttons + 2D Profile toggle
    const speedRow = document.createElement('div');
    speedRow.className = 'flex items-center gap-1.5';

    for (const spd of SPEEDS) {
      const btn = document.createElement('button');
      btn.id = `${this.scope}-attack-speed-${spd}`;
      btn.type = 'button';
      btn.textContent = `${spd}×`;
      btn.addEventListener('click', () => {
        this.callbacks.onSetSpeed(spd);
      });
      this.speedBtns.set(spd, btn);
      speedRow.append(btn);
    }

    this.profileBtnEl = document.createElement('button');
    this.profileBtnEl.id = `${this.scope}-attack-profile-btn`;
    this.profileBtnEl.type = 'button';
    this.profileBtnEl.addEventListener('click', () => {
      this.callbacks.onToggleProfile();
    });
    speedRow.append(this.profileBtnEl, createHelpButton('dem_z11_profile', this.scope));

    // Scrub slider + live cursor readout
    const scrubHeader = document.createElement('div');
    scrubHeader.className = 'flex items-center justify-between gap-2';
    this.cursorStatusEl = document.createElement('span');
    this.cursorStatusEl.id = `${this.scope}-attack-live-status`;
    this.cursorStatusEl.className = 'font-mono-tabular text-[10px] font-semibold px-2 py-0.5 rounded-md';
    this.cursorTelemetryEl = document.createElement('span');
    this.cursorTelemetryEl.className = 'font-mono-tabular text-[11px] text-slate-300 truncate';
    const cursorLeft = document.createElement('div');
    cursorLeft.className = 'flex items-center gap-1 shrink-0';
    cursorLeft.append(this.cursorStatusEl, createHelpButton('doppler_notch', this.scope));
    scrubHeader.append(cursorLeft, this.cursorTelemetryEl);

    this.scrubSliderEl = document.createElement('input');
    this.scrubSliderEl.id = `${this.scope}-attack-scrub-slider`;
    this.scrubSliderEl.type = 'range';
    this.scrubSliderEl.min = '0';
    this.scrubSliderEl.max = '1000';
    this.scrubSliderEl.step = '1';
    this.scrubSliderEl.className = 'tactical-slider';
    this.scrubSliderEl.addEventListener('input', () => {
      const val = Number(this.scrubSliderEl?.value ?? 0) / 1000;
      this.callbacks.onScrub(val);
    });

    this.salvoTelemetryEl = document.createElement('div');
    this.salvoTelemetryEl.id = `${this.scope}-salvo-telemetry`;
    this.salvoTelemetryEl.hidden = true;
    this.salvoTelemetryEl.className =
      'rounded-lg bg-black/40 border border-cyan-500/30 px-2.5 py-1.5 font-mono-tabular text-[10px] text-cyan-200 leading-snug';

    playBox.append(playRow, speedRow, scrubHeader, this.scrubSliderEl, this.salvoTelemetryEl);

    // 2b. Live Multi-Payload Salvo Playback Controls (Payloads 1..12, Decoys 0..4, Wave Spacing)
    const salvoBox = document.createElement('div');
    salvoBox.id = `${this.scope}-salvo-card`;
    salvoBox.className = 'rounded-xl bg-slate-900/75 border border-slate-700/50 p-3 space-y-2';

    const salvoHead = document.createElement('div');
    salvoHead.className = 'flex items-center justify-between gap-2';
    const salvoHeadLeft = document.createElement('div');
    salvoHeadLeft.className = 'flex items-center gap-1';
    const salvoTitle = document.createElement('span');
    salvoTitle.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-cyan-300';
    salvoTitle.textContent = 'Live Salvo Playback';
    salvoHeadLeft.append(salvoTitle, createHelpButton('salvo_playback', this.scope));

    const spacingWrap = document.createElement('div');
    spacingWrap.className = 'flex items-center gap-1';
    this.salvoTightBtnEl = document.createElement('button');
    this.salvoTightBtnEl.id = `${this.scope}-salvo-spacing-tight_3s`;
    this.salvoTightBtnEl.type = 'button';
    this.salvoTightBtnEl.textContent = '3s Wave';
    this.salvoTightBtnEl.addEventListener('click', () => {
      this.callbacks.onUpdateSalvoConfig({ spacingMode: 'tight_3s' });
    });

    this.salvoStaggerBtnEl = document.createElement('button');
    this.salvoStaggerBtnEl.id = `${this.scope}-salvo-spacing-staggered_8s`;
    this.salvoStaggerBtnEl.type = 'button';
    this.salvoStaggerBtnEl.textContent = '8s Stagger';
    this.salvoStaggerBtnEl.addEventListener('click', () => {
      this.callbacks.onUpdateSalvoConfig({ spacingMode: 'staggered_8s' });
    });
    spacingWrap.append(this.salvoTightBtnEl, this.salvoStaggerBtnEl);
    salvoHead.append(salvoHeadLeft, spacingWrap);

    const steppersRow = document.createElement('div');
    steppersRow.className = 'grid grid-cols-2 gap-2';

    const makeStepper = (
      key: 'payloads' | 'decoys',
      label: string,
      onDelta: (delta: number) => void,
    ): { readonly el: HTMLElement; readonly valEl: HTMLElement } => {
      const box = document.createElement('div');
      box.className =
        'flex items-center justify-between gap-1 rounded-lg bg-[#0b0f14] border border-slate-700/50 px-2 py-1';
      const lbl = document.createElement('span');
      lbl.className = 'text-[10px] font-medium text-slate-300';
      lbl.textContent = label;
      const ctrls = document.createElement('div');
      ctrls.className = 'flex items-center gap-1';
      const decBtn = document.createElement('button');
      decBtn.id = `${this.scope}-salvo-${key}-dec`;
      decBtn.type = 'button';
      decBtn.setAttribute('aria-label', `Decrease ${label}`);
      decBtn.textContent = '−';
      decBtn.className =
        'w-7 h-7 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs cursor-pointer';
      decBtn.addEventListener('click', () => onDelta(-1));

      const valEl = document.createElement('span');
      valEl.id = `${this.scope}-salvo-${key}-val`;
      valEl.className = 'font-mono-tabular text-xs font-bold text-cyan-200 min-w-[20px] text-center';
      valEl.textContent = key === 'payloads' ? '1' : '0';

      const incBtn = document.createElement('button');
      incBtn.id = `${this.scope}-salvo-${key}-inc`;
      incBtn.type = 'button';
      incBtn.setAttribute('aria-label', `Increase ${label}`);
      incBtn.textContent = '+';
      incBtn.className =
        'w-7 h-7 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs cursor-pointer';
      incBtn.addEventListener('click', () => onDelta(1));

      ctrls.append(decBtn, valEl, incBtn);
      box.append(lbl, ctrls);
      return { el: box, valEl };
    };

    const payStep = makeStepper('payloads', 'Payloads', (d) => {
      this.callbacks.onUpdateSalvoConfig({
        payloadCount: Math.max(1, Math.min(12, this.latestSalvoConfig.payloadCount + d)),
      });
    });
    const decStep = makeStepper('decoys', 'Decoys', (d) => {
      this.callbacks.onUpdateSalvoConfig({
        decoyCount: Math.max(0, Math.min(4, this.latestSalvoConfig.decoyCount + d)),
      });
    });
    this.salvoPayloadsValEl = payStep.valEl;
    this.salvoDecoysValEl = decStep.valEl;
    steppersRow.append(payStep.el, decStep.el);
    salvoBox.append(salvoHead, steppersRow);

    // 3. Route Editor Controls
    const routeBox = document.createElement('div');
    routeBox.className = 'space-y-1.5';

    const routeHead = document.createElement('div');
    routeHead.className = 'flex items-baseline justify-between';
    const routeLabel = document.createElement('span');
    routeLabel.className = 'text-[11px] font-semibold uppercase tracking-wider text-slate-300';
    routeLabel.textContent = 'Attack Corridor';
    this.routeMetaEl = document.createElement('span');
    this.routeMetaEl.className = 'font-mono-tabular text-[10px] text-cyan-300';
    routeHead.append(routeLabel, this.routeMetaEl);

    const routeActions = document.createElement('div');
    routeActions.className = 'grid grid-cols-3 gap-1.5';

    this.plotBtnEl = document.createElement('button');
    this.plotBtnEl.id = `${this.scope}-attack-plot-btn`;
    this.plotBtnEl.type = 'button';
    this.plotBtnEl.textContent = 'Plot Route';
    this.plotBtnEl.addEventListener('click', () => {
      this.callbacks.onStartPlotRoute();
    });

    const resetBtn = document.createElement('button');
    resetBtn.id = `${this.scope}-attack-reset-btn`;
    resetBtn.type = 'button';
    resetBtn.textContent = 'Default';
    resetBtn.className =
      'min-h-[40px] rounded-xl text-[11px] font-medium bg-slate-800/80 text-slate-200 border border-slate-600/45 hover:bg-slate-700/80 cursor-pointer';
    resetBtn.addEventListener('click', () => {
      this.callbacks.onResetRoute();
    });

    const clearBtn = document.createElement('button');
    clearBtn.id = `${this.scope}-attack-clear-btn`;
    clearBtn.type = 'button';
    clearBtn.textContent = 'Clear';
    clearBtn.className =
      'min-h-[40px] rounded-xl text-[11px] font-medium bg-red-500/14 text-red-300 border border-red-500/40 hover:bg-red-500/24 cursor-pointer';
    clearBtn.addEventListener('click', () => {
      this.callbacks.onClearRoute();
    });

    routeActions.append(this.plotBtnEl, resetBtn, clearBtn);
    routeBox.append(routeHead, routeActions);

    // 3b. Multi-Axis Coordinated Pincer Controls (1..4 Axes)
    const axesBox = document.createElement('div');
    axesBox.id = `${this.scope}-axes-card`;
    axesBox.className = 'rounded-xl bg-slate-900/75 border border-slate-700/50 p-3 space-y-2';

    const axesHead = document.createElement('div');
    axesHead.className = 'flex items-center justify-between gap-2';
    const axesTitleWrap = document.createElement('div');
    axesTitleWrap.className = 'flex items-center gap-1';
    const axesTitle = document.createElement('span');
    axesTitle.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-amber-300';
    axesTitle.textContent = 'Coordinated Strike Axes (1–4)';
    axesTitleWrap.append(axesTitle, createHelpButton('multi_axis_pincer', this.scope));
    this.addAxisBtnEl = document.createElement('button');
    this.addAxisBtnEl.id = `${this.scope}-axis-add-btn`;
    this.addAxisBtnEl.type = 'button';
    this.addAxisBtnEl.textContent = '+ Add Axis';
    this.addAxisBtnEl.className =
      'min-h-[32px] px-2 rounded-lg text-[10px] font-semibold bg-amber-500/18 text-amber-200 border border-amber-500/45 hover:bg-amber-500/28 disabled:opacity-40 cursor-pointer';
    this.addAxisBtnEl.addEventListener('click', () => {
      this.callbacks.onAddAxis();
    });
    axesHead.append(axesTitleWrap, this.addAxisBtnEl);

    this.axisListEl = document.createElement('div');
    this.axisListEl.id = `${this.scope}-axis-pills`;
    this.axisListEl.className = 'flex flex-wrap gap-1.5';
    this.lastAxesKey = '';

    const pincerRow = document.createElement('div');
    pincerRow.className = 'grid grid-cols-2 gap-1.5';
    const p2Btn = document.createElement('button');
    p2Btn.id = `${this.scope}-pincer-2-btn`;
    p2Btn.type = 'button';
    p2Btn.textContent = '2-Axis 180° Pincer';
    p2Btn.className =
      'min-h-[38px] px-2 rounded-lg text-[11px] font-semibold bg-slate-800/90 text-slate-200 border border-slate-600/55 hover:border-amber-400/55 hover:text-amber-200 cursor-pointer transition-colors';
    p2Btn.addEventListener('click', () => {
      this.callbacks.onQuickPincer(2);
    });

    const p3Btn = document.createElement('button');
    p3Btn.id = `${this.scope}-pincer-3-btn`;
    p3Btn.type = 'button';
    p3Btn.textContent = '3-Axis 120° Pincer';
    p3Btn.className =
      'min-h-[38px] px-2 rounded-lg text-[11px] font-semibold bg-slate-800/90 text-slate-200 border border-slate-600/55 hover:border-violet-400/55 hover:text-violet-200 cursor-pointer transition-colors';
    p3Btn.addEventListener('click', () => {
      this.callbacks.onQuickPincer(3);
    });
    pincerRow.append(p2Btn, p3Btn);

    axesBox.append(axesHead, this.axisListEl, pincerRow);

    // 4. Threat Profile Selector
    const threatBox = document.createElement('div');
    threatBox.className = 'space-y-1.5';
    const threatHeader = document.createElement('div');
    threatHeader.className = 'flex items-center gap-1';
    const threatLabel = document.createElement('div');
    threatLabel.className = 'text-[11px] font-semibold uppercase tracking-wider text-slate-300';
    threatLabel.textContent = 'Threat Profile (Syncs Altitude & RCS)';
    threatHeader.append(threatLabel, createHelpButton('ballistic_trajectory', this.scope));

    const threatGrid = document.createElement('div');
    threatGrid.className = 'grid grid-cols-2 gap-1.5';
    for (const threat of THREAT_PRESET_LIST) {
      const btn = document.createElement('button');
      btn.id = `${this.scope}-threat-${threat.id}`;
      btn.type = 'button';
      btn.addEventListener('click', () => {
        this.callbacks.onSelectThreat(threat.id);
      });
      const nameEl = document.createElement('div');
      nameEl.className = 'text-[11px] font-semibold truncate';
      nameEl.textContent = threat.name;
      const specEl = document.createElement('div');
      specEl.className = 'font-mono-tabular text-[10px] opacity-80 truncate';
      const machVal = (threat.speedKmh / 1224).toFixed(1);
      specEl.textContent =
        threat.flightProfile === 'ballistic'
          ? `Mach ${machVal} · Ballistic`
          : threat.flightProfile === 'quasi_ballistic'
            ? `Mach ${machVal} · Quasi-BMD`
            : `${threat.speedKmh} km/h · ${threat.defaultRcsM2} m²`;
      btn.append(nameEl, specEl);
      this.threatBtns.set(threat.id, btn);
      threatGrid.append(btn);
    }
    threatBox.append(threatHeader, threatGrid);

    section.append(verdictCard, playBox, salvoBox, routeBox, axesBox, threatBox);
    frag.append(section);
    container.replaceChildren(frag);
    this.patch(state);
  }

  patchProgressOnly(state: ScenarioState): void {
    if (!this.mounted || !this.scrubSliderEl) {
      return;
    }
    const desired = String(Math.round(state.playbackProgress * 1000));
    if (this.scrubSliderEl.value !== desired) {
      this.scrubSliderEl.value = desired;
    }
    this.patchCursorReadout(state);
  }

  private patchCursorReadout(state: ScenarioState): void {
    if (!this.cursorStatusEl || !this.cursorTelemetryEl) {
      return;
    }

    // Live Salvo Telemetry Strip when multi-payload mode is active
    if (this.salvoTelemetryEl) {
      const salvo = state.salvoResult;
      if (isMultiPayloadSalvoActive(state)) {
        this.salvoTelemetryEl.hidden = false;
        if (state.salvoComputing && !salvo) {
          this.salvoTelemetryEl.textContent = 'Computing 3D multi-payload salvo…';
        } else if (salvo) {
          const tNow = state.playbackProgress * salvo.totalDurationSec;
          const isInitial = state.playbackProgress <= 0.001;
          const finalSummary =
            `Final: ${salvo.interceptedRealCount}/${salvo.totalRealPayloads} Intercepted` +
            (salvo.lateKeepOutRealCount > 0 ? ` · ${salvo.lateKeepOutRealCount} Late KO` : '') +
            ` · ${salvo.leakerRealCount} Leakers · ${salvo.totalInterceptorsFired} SAMs Fired`;

          if (isInitial) {
            this.salvoTelemetryEl.textContent = `Salvo Ready · ${finalSummary}`;
          } else {
            let interceptedNow = 0;
            let airborneNow = 0;
            let leakersNow = 0;
            for (const p of salvo.payloads) {
              if (p.isDecoy) continue;
              if (
                (p.outcome === 'intercepted' || p.outcome === 'late_hit_keepout') &&
                p.interceptTimeSec !== null &&
                tNow >= p.interceptTimeSec
              ) {
                interceptedNow += 1;
              } else if (tNow >= p.arrivalTimeSec) {
                leakersNow += 1;
              } else if (tNow >= p.launchTimeSec) {
                airborneNow += 1;
              }
            }
            const firedNow = salvo.interceptorFlights.filter((f) => tNow >= f.absLaunchTimeSec).length;
            this.salvoTelemetryEl.textContent =
              `T+${formatDuration(tNow)} · Airborne ${airborneNow} · Intercepted ${interceptedNow}/${salvo.totalRealPayloads} · Leakers ${leakersNow} · SAMs Fired ${firedNow} | ${finalSummary}`;
          }
        } else {
          this.salvoTelemetryEl.textContent = 'Plot route to compute salvo playback';
        }
      } else {
        this.salvoTelemetryEl.hidden = true;
      }
    }

    const samples = state.pathAnalysis?.samples ?? [];
    const isBallistic =
      state.pathAnalysis?.flightProfile === 'ballistic' ||
      state.pathAnalysis?.flightProfile === 'quasi_ballistic';
    const interp = isBallistic
      ? interpolateSampleAtTime(
          samples,
          state.playbackProgress * (state.pathAnalysis?.totalDurationSec ?? 0),
        )
      : interpolateSampleAtProgress(samples, state.playbackProgress);
    if (!interp) {
      this.cursorStatusEl.textContent = state.pathComputing ? 'ANALYZING…' : 'READY';
      this.cursorStatusEl.className =
        'font-mono-tabular text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-800 text-slate-400';
      this.cursorTelemetryEl.textContent = 'Plot ≥ 2 waypoints';
      return;
    }

    const s = interp.sample;
    if (s.inDopplerNotch) {
      this.cursorStatusEl.textContent = 'DOPPLER NOTCH';
      this.cursorStatusEl.className =
        'font-mono-tabular text-[10px] font-semibold px-2 py-0.5 rounded-md bg-violet-500/20 text-violet-200 border border-violet-400/45';
    } else if (s.state === 'locked') {
      this.cursorStatusEl.textContent = 'SAM LOCKED';
      this.cursorStatusEl.className =
        'font-mono-tabular text-[10px] font-semibold px-2 py-0.5 rounded-md bg-red-500/20 text-red-300 border border-red-500/45';
    } else if (s.state === 'detected') {
      this.cursorStatusEl.textContent = 'DETECTED';
      this.cursorStatusEl.className =
        'font-mono-tabular text-[10px] font-semibold px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/45';
    } else {
      this.cursorStatusEl.textContent = 'MASKED';
      this.cursorStatusEl.className =
        'font-mono-tabular text-[10px] font-semibold px-2 py-0.5 rounded-md bg-sky-500/18 text-sky-200 border border-sky-400/40';
    }

    const altStr =
      interp.altitudeMsl >= 10_000
        ? `${(interp.altitudeMsl / 1000).toFixed(1)}km MSL`
        : `${Math.round(interp.altitudeMsl).toLocaleString()}m MSL`;
    const phaseSuffix = s.flightPhase ? ` · ${s.flightPhase.toUpperCase()}` : '';
    this.cursorTelemetryEl.textContent = `${s.distanceKm.toFixed(1)} km · T+${formatDuration(s.timeSec)} · ${altStr}${phaseSuffix}`;
  }

  private patch(state: ScenarioState): void {
    this.latestSalvoConfig = state.salvoConfig;
    if (this.salvoPayloadsValEl) {
      this.salvoPayloadsValEl.textContent = String(state.salvoConfig.payloadCount);
    }
    if (this.salvoDecoysValEl) {
      this.salvoDecoysValEl.textContent = String(state.salvoConfig.decoyCount);
    }
    if (this.salvoTightBtnEl && this.salvoStaggerBtnEl) {
      const tight = state.salvoConfig.spacingMode === 'tight_3s';
      this.salvoTightBtnEl.setAttribute('aria-pressed', tight ? 'true' : 'false');
      this.salvoStaggerBtnEl.setAttribute('aria-pressed', tight ? 'false' : 'true');
      const onCls =
        'min-h-[28px] px-2 rounded-md font-mono-tabular text-[10px] font-semibold bg-cyan-500/20 text-cyan-200 border border-cyan-400/50 cursor-pointer';
      const offCls =
        'min-h-[28px] px-2 rounded-md font-mono-tabular text-[10px] text-slate-400 bg-slate-800/80 border border-slate-700/50 hover:text-slate-200 cursor-pointer';
      this.salvoTightBtnEl.className = tight ? onCls : offCls;
      this.salvoStaggerBtnEl.className = tight ? offCls : onCls;
    }

    const analysis = state.pathAnalysis;
    const verdict = analysis?.verdict ?? null;

    if (this.verdictCardEl && this.verdictBadgeEl && this.verdictSummaryEl) {
      if (state.pathComputing && !verdict) {
        this.verdictBadgeEl.textContent = 'COMPUTING…';
        this.verdictBadgeEl.className =
          'font-mono-tabular text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-800 text-emerald-300 border border-emerald-500/35';
        this.verdictSummaryEl.textContent = 'Evaluating DEM terrain LOS & SAM engagement envelopes…';
        this.verdictCardEl.className =
          'rounded-xl bg-slate-900/80 border border-slate-700/50 p-3 space-y-2';
      } else if (!verdict) {
        this.verdictBadgeEl.textContent = 'NO ROUTE';
        this.verdictBadgeEl.className =
          'font-mono-tabular text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-800 text-slate-400 border border-slate-600/40';
        this.verdictSummaryEl.textContent = 'Tap "Plot Route" or "Default" to evaluate an attack vector.';
        this.verdictCardEl.className =
          'rounded-xl bg-slate-900/80 border border-slate-700/50 p-3 space-y-2';
      } else if (verdict.level === 'intercepted') {
        this.verdictBadgeEl.textContent = verdict.engagedViaDatalink
          ? `${verdict.label} · IACCS`
          : verdict.label;
        this.verdictBadgeEl.className =
          'font-mono-tabular text-[10px] font-semibold px-2 py-0.5 rounded-md bg-red-500/20 text-red-200 border border-red-500/50';
        this.verdictSummaryEl.textContent = verdict.summary;
        this.verdictCardEl.className =
          'rounded-xl bg-red-950/35 border border-red-500/45 p-3 space-y-2';
      } else if (verdict.level === 'marginal') {
        this.verdictBadgeEl.textContent = verdict.engagedViaDatalink
          ? `${verdict.label} · IACCS`
          : verdict.label;
        this.verdictBadgeEl.className =
          'font-mono-tabular text-[10px] font-semibold px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-200 border border-amber-500/50';
        this.verdictSummaryEl.textContent = verdict.summary;
        this.verdictCardEl.className =
          'rounded-xl bg-amber-950/30 border border-amber-500/45 p-3 space-y-2';
      } else {
        this.verdictBadgeEl.textContent = verdict.label;
        this.verdictBadgeEl.className =
          'font-mono-tabular text-[10px] font-semibold px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-200 border border-emerald-500/45';
        this.verdictSummaryEl.textContent = verdict.summary;
        this.verdictCardEl.className =
          'rounded-xl bg-emerald-950/25 border border-emerald-500/40 p-3 space-y-2';
      }
    }

    if (this.exposureValEl && this.lockValEl && this.firstDetectValEl && this.batteryValEl) {
      if (verdict) {
        this.exposureValEl.textContent = `${verdict.totalExposureSec.toFixed(1)}s (${verdict.exposedDistancePct.toFixed(0)}%)`;
        this.lockValEl.textContent = `${verdict.longestContinuousLockSec.toFixed(1)}s`;
        this.firstDetectValEl.textContent =
          verdict.firstDetectionKm !== null ? `${verdict.firstDetectionKm.toFixed(1)} km` : 'None';
        this.batteryValEl.textContent = verdict.interceptingRadarLabel
          ? verdict.interceptInsideKeepOut && verdict.interceptDistToTargetKm != null
            ? `${verdict.interceptingRadarLabel} (${verdict.interceptDistToTargetKm.toFixed(1)} km · Late)`
            : verdict.engagedViaDatalink && verdict.cueingSensorLabel
              ? `${verdict.interceptingRadarLabel} (via ${verdict.cueingSensorLabel})`
              : verdict.interceptingRadarLabel
          : 'None';
      } else {
        this.exposureValEl.textContent = '—';
        this.lockValEl.textContent = '—';
        this.firstDetectValEl.textContent = '—';
        this.batteryValEl.textContent = '—';
      }
    }

    if (this.playBtnEl) {
      const canPlay = (analysis?.samples.length ?? 0) >= 2;
      this.playBtnEl.disabled = !canPlay;
      this.playBtnEl.textContent = state.isPlaying ? 'Pause' : 'Play Strike';
      this.playBtnEl.className = !canPlay
        ? 'flex-1 min-h-[42px] rounded-xl text-xs font-semibold bg-slate-900/50 text-slate-500 border border-slate-700/40 cursor-not-allowed'
        : state.isPlaying
          ? 'flex-1 min-h-[42px] rounded-xl text-xs font-semibold bg-amber-500/20 text-amber-200 border border-amber-500/45 hover:bg-amber-500/30 cursor-pointer'
          : 'flex-1 min-h-[42px] rounded-xl text-xs font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-500/45 hover:bg-emerald-500/30 cursor-pointer';
    }

    for (const [spd, btn] of this.speedBtns.entries()) {
      const active = state.playbackSpeed === spd;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.className = active
        ? 'min-h-[38px] px-2.5 rounded-lg font-mono-tabular text-[11px] font-semibold bg-cyan-500/20 text-cyan-200 border border-cyan-500/45 cursor-pointer'
        : 'min-h-[38px] px-2.5 rounded-lg font-mono-tabular text-[11px] text-slate-300 bg-slate-800/75 border border-slate-700/45 hover:text-white cursor-pointer';
    }

    if (this.profileBtnEl) {
      this.profileBtnEl.setAttribute('aria-pressed', state.profileOpen ? 'true' : 'false');
      this.profileBtnEl.textContent = state.profileOpen ? 'Hide 2D Profile' : '2D Profile';
      this.profileBtnEl.className = state.profileOpen
        ? 'flex-1 min-h-[38px] px-2.5 rounded-lg text-[11px] font-semibold bg-cyan-500/20 text-cyan-200 border border-cyan-500/45 cursor-pointer whitespace-nowrap'
        : 'flex-1 min-h-[38px] px-2.5 rounded-lg text-[11px] font-medium bg-slate-800/75 text-slate-200 border border-slate-600/45 hover:border-cyan-500/40 cursor-pointer whitespace-nowrap';
    }

    if (this.routeMetaEl) {
      const threat = THREAT_PRESETS[state.threatId];
      const activeWps = getActiveAxisWaypoints(state);
      const activeAx = state.attackAxes.find((a) => a.id === state.activeAxisId);
      const axPrefix = state.attackAxes.length > 1 && activeAx ? `${activeAx.label} · ` : '';
      if (analysis && analysis.totalDistanceKm > 0) {
        const bmdSuffix = analysis.apogeeMetersMsl
          ? ` · Apogee ${Math.round(analysis.apogeeMetersMsl / 1000)}km`
          : '';
        this.routeMetaEl.textContent = `${axPrefix}${activeWps.length} WPT · ${analysis.totalDistanceKm.toFixed(0)} km · ${formatDuration(analysis.totalDurationSec)}${bmdSuffix} (${threat.shortName})`;
      } else {
        this.routeMetaEl.textContent = `${axPrefix}${activeWps.length} WPT`;
      }
    }

    if (this.addAxisBtnEl) {
      this.addAxisBtnEl.disabled = state.attackAxes.length >= MAX_ATTACK_AXES;
    }

    if (this.axisListEl) {
      const axesKey = `${state.activeAxisId}|${state.attackAxes.map((a) => `${a.id}:${a.label}:${a.waypoints.length}`).join(',')}`;
      if (axesKey !== this.lastAxesKey) {
        this.lastAxesKey = axesKey;
        const frag = document.createDocumentFragment();
        const activeClasses = [
          'bg-emerald-500/22 text-emerald-200 border-emerald-400/60',
          'bg-amber-500/22 text-amber-200 border-amber-400/60',
          'bg-violet-500/22 text-violet-200 border-violet-400/60',
          'bg-cyan-500/22 text-cyan-200 border-cyan-400/60',
        ];
        state.attackAxes.forEach((ax, idx) => {
          const isActive = ax.id === state.activeAxisId;
          const chip = document.createElement('div');
          chip.className = 'inline-flex items-center gap-0.5';

          const selBtn = document.createElement('button');
          selBtn.id = `${this.scope}-axis-pill-${ax.id}`;
          selBtn.type = 'button';
          selBtn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
          selBtn.textContent = `${ax.label} (${ax.waypoints.length})`;
          selBtn.className = isActive
            ? `min-h-[34px] px-2 rounded-lg font-mono-tabular text-[10px] font-semibold border cursor-pointer ${activeClasses[idx % activeClasses.length]}`
            : 'min-h-[34px] px-2 rounded-lg font-mono-tabular text-[10px] text-slate-300 bg-slate-800/80 border border-slate-700/50 hover:text-white cursor-pointer';
          selBtn.addEventListener('click', () => {
            this.callbacks.onSelectAxis(ax.id);
          });
          chip.append(selBtn);

          if (idx > 0) {
            const delBtn = document.createElement('button');
            delBtn.id = `${this.scope}-axis-del-${ax.id}`;
            delBtn.type = 'button';
            delBtn.setAttribute('aria-label', `Remove ${ax.label}`);
            delBtn.textContent = '×';
            delBtn.className =
              'min-h-[34px] px-1.5 rounded-lg text-xs font-bold text-slate-400 bg-slate-800/80 border border-slate-700/50 hover:text-red-300 hover:border-red-500/45 cursor-pointer';
            delBtn.addEventListener('click', () => {
              this.callbacks.onRemoveAxis(ax.id);
            });
            chip.append(delBtn);
          }

          frag.append(chip);
        });
        this.axisListEl.replaceChildren(frag);
      }
    }

    if (this.plotBtnEl) {
      const plotting = state.interactionMode.kind === 'plot_route';
      this.plotBtnEl.textContent = plotting ? 'Plotting…' : 'Plot Route';
      this.plotBtnEl.className = plotting
        ? 'min-h-[40px] rounded-xl text-[11px] font-semibold bg-cyan-500/25 text-cyan-100 border border-cyan-400/55 cursor-pointer'
        : 'min-h-[40px] rounded-xl text-[11px] font-semibold bg-cyan-500/14 text-cyan-200 border border-cyan-500/40 hover:bg-cyan-500/24 cursor-pointer';
    }

    for (const [id, btn] of this.threatBtns.entries()) {
      const active = state.threatId === id;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.className = active
        ? 'min-h-[44px] text-left px-2.5 py-1.5 rounded-xl bg-emerald-500/18 text-emerald-200 border border-emerald-500/45 cursor-pointer transition-colors'
        : 'min-h-[44px] text-left px-2.5 py-1.5 rounded-xl bg-slate-900/70 text-slate-300 border border-slate-700/45 hover:border-slate-500/60 cursor-pointer transition-colors';
    }

    this.patchProgressOnly(state);
  }
}
