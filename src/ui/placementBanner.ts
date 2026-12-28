import { RADAR_PRESETS } from '../data';
import type { MapInteractionMode } from '../state/store';
import type { RadarSite } from '../types';

export interface PlacementBannerCallbacks {
  readonly onDropAtCenter: () => void;
  readonly onCancel: () => void;
}

/**
 * Floating action banner displayed during tap-to-place or reposition mode
 * with thumb-friendly "Drop at Center" and "Cancel" controls.
 */
export class PlacementBanner {
  readonly element: HTMLElement;
  private readonly messageEl: HTMLElement;

  constructor(callbacks: PlacementBannerCallbacks) {
    this.element = document.createElement('div');
    this.element.id = 'placement-banner';
    this.element.hidden = true;
    this.element.setAttribute('role', 'status');
    this.element.setAttribute('aria-live', 'polite');
    this.element.className =
      'tactical-surface fixed left-1/2 -translate-x-1/2 z-40 flex flex-wrap items-center justify-center gap-2 rounded-2xl px-3.5 py-2.5 border border-cyan-500/45 bg-[#0b131d]/95 shadow-2xl shadow-black/70 max-w-[calc(100vw-24px)]';
    this.element.style.bottom = 'calc(var(--mobile-sheet-collapsed) + var(--safe-bottom) + 14px)';

    this.messageEl = document.createElement('span');
    this.messageEl.id = 'placement-banner-message';
    this.messageEl.className = 'text-xs font-medium text-cyan-200 whitespace-nowrap';

    const dropBtn = document.createElement('button');
    dropBtn.id = 'placement-drop-center-btn';
    dropBtn.type = 'button';
    dropBtn.textContent = 'Drop at Center';
    dropBtn.className =
      'min-h-[40px] px-3 rounded-xl text-[11px] font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-500/45 hover:bg-emerald-500/30 cursor-pointer whitespace-nowrap';
    dropBtn.addEventListener('click', () => {
      callbacks.onDropAtCenter();
    });

    const cancelBtn = document.createElement('button');
    cancelBtn.id = 'placement-cancel-btn';
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.className =
      'min-h-[40px] px-3 rounded-xl text-[11px] font-medium text-slate-300 bg-slate-800/80 border border-slate-600/50 hover:text-white cursor-pointer whitespace-nowrap';
    cancelBtn.addEventListener('click', () => {
      callbacks.onCancel();
    });

    this.element.append(this.messageEl, dropBtn, cancelBtn);
  }

  update(mode: MapInteractionMode, radars: readonly RadarSite[]): void {
    if (mode.kind === 'idle') {
      this.element.hidden = true;
      return;
    }

    this.element.hidden = false;
    if (mode.kind === 'place_new') {
      const preset = RADAR_PRESETS[mode.presetId];
      this.messageEl.textContent = `Tap map to place ${preset.shortName}`;
    } else {
      const site = radars.find((r) => r.id === mode.radarId);
      this.messageEl.textContent = `Tap map to move ${site?.label ?? 'radar'}`;
    }
  }
}
