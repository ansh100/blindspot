import { RADAR_PRESETS } from '../data';
import type { MapInteractionMode } from '../state/store';
import type { GeoPoint, RadarSite } from '../types';

export interface PlacementBannerCallbacks {
  readonly onDropAtCenter: () => void;
  readonly onUndoWaypoint: () => void;
  readonly onClearWaypoints: () => void;
  readonly onFinishRoute: () => void;
  readonly onCancel: () => void;
}

/**
 * Floating action banner displayed during tap-to-place, reposition, or route-plotting mode
 * with thumb-friendly controls for iOS touchscreens and desktop.
 */
export class PlacementBanner {
  readonly element: HTMLElement;
  private readonly messageEl: HTMLElement;
  private readonly undoBtn: HTMLButtonElement;
  private readonly clearBtn: HTMLButtonElement;
  private readonly finishBtn: HTMLButtonElement;
  private readonly cancelBtn: HTMLButtonElement;

  constructor(callbacks: PlacementBannerCallbacks) {
    this.element = document.createElement('div');
    this.element.id = 'placement-banner';
    this.element.hidden = true;
    this.element.setAttribute('role', 'status');
    this.element.setAttribute('aria-live', 'polite');
    this.element.className =
      'tactical-surface fixed left-1/2 -translate-x-1/2 z-40 flex flex-wrap items-center justify-center gap-1.5 rounded-2xl px-3 py-2 border border-cyan-500/45 bg-[#0b131d]/95 shadow-2xl shadow-black/70 max-w-[calc(100vw-20px)]';
    this.element.style.bottom = 'calc(var(--mobile-sheet-collapsed) + var(--safe-bottom) + 14px)';

    this.messageEl = document.createElement('span');
    this.messageEl.id = 'placement-banner-message';
    this.messageEl.className = 'text-xs font-medium text-cyan-200 whitespace-nowrap px-1';

    const dropBtn = document.createElement('button');
    dropBtn.id = 'placement-drop-center-btn';
    dropBtn.type = 'button';
    dropBtn.textContent = 'Drop at Center';
    dropBtn.className =
      'min-h-[40px] px-2.5 rounded-xl text-[11px] font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-500/45 hover:bg-emerald-500/30 cursor-pointer whitespace-nowrap';
    dropBtn.addEventListener('click', () => {
      callbacks.onDropAtCenter();
    });

    this.undoBtn = document.createElement('button');
    this.undoBtn.id = 'placement-undo-btn';
    this.undoBtn.type = 'button';
    this.undoBtn.textContent = 'Undo';
    this.undoBtn.hidden = true;
    this.undoBtn.className =
      'min-h-[40px] px-2.5 rounded-xl text-[11px] font-medium text-slate-200 bg-slate-800/85 border border-slate-600/50 hover:text-white cursor-pointer whitespace-nowrap';
    this.undoBtn.addEventListener('click', () => {
      callbacks.onUndoWaypoint();
    });

    this.clearBtn = document.createElement('button');
    this.clearBtn.id = 'placement-clear-btn';
    this.clearBtn.type = 'button';
    this.clearBtn.textContent = 'Clear';
    this.clearBtn.hidden = true;
    this.clearBtn.className =
      'min-h-[40px] px-2.5 rounded-xl text-[11px] font-medium text-red-300 bg-red-500/14 border border-red-500/40 hover:bg-red-500/24 cursor-pointer whitespace-nowrap';
    this.clearBtn.addEventListener('click', () => {
      callbacks.onClearWaypoints();
    });

    this.finishBtn = document.createElement('button');
    this.finishBtn.id = 'placement-finish-btn';
    this.finishBtn.type = 'button';
    this.finishBtn.textContent = 'Finish';
    this.finishBtn.hidden = true;
    this.finishBtn.className =
      'min-h-[40px] px-3 rounded-xl text-[11px] font-semibold text-cyan-100 bg-cyan-500/22 border border-cyan-400/55 hover:bg-cyan-500/32 cursor-pointer whitespace-nowrap';
    this.finishBtn.addEventListener('click', () => {
      callbacks.onFinishRoute();
    });

    this.cancelBtn = document.createElement('button');
    this.cancelBtn.id = 'placement-cancel-btn';
    this.cancelBtn.type = 'button';
    this.cancelBtn.textContent = 'Cancel';
    this.cancelBtn.className =
      'min-h-[40px] px-2.5 rounded-xl text-[11px] font-medium text-slate-300 bg-slate-800/80 border border-slate-600/50 hover:text-white cursor-pointer whitespace-nowrap';
    this.cancelBtn.addEventListener('click', () => {
      callbacks.onCancel();
    });

    this.element.append(
      this.messageEl,
      dropBtn,
      this.undoBtn,
      this.clearBtn,
      this.finishBtn,
      this.cancelBtn,
    );
  }

  update(
    mode: MapInteractionMode,
    radars: readonly RadarSite[],
    waypoints: readonly GeoPoint[],
  ): void {
    if (mode.kind === 'idle') {
      this.element.hidden = true;
      return;
    }

    this.element.hidden = false;
    const isRoute = mode.kind === 'plot_route';
    this.undoBtn.hidden = !isRoute;
    this.clearBtn.hidden = !isRoute;
    this.finishBtn.hidden = !isRoute;
    this.cancelBtn.hidden = isRoute;

    if (mode.kind === 'place_new') {
      const preset = RADAR_PRESETS[mode.presetId];
      this.messageEl.textContent = `Tap map to place ${preset.shortName}`;
    } else if (mode.kind === 'reposition') {
      const site = radars.find((r) => r.id === mode.radarId);
      this.messageEl.textContent = `Tap map to move ${site?.label ?? 'radar'}`;
    } else {
      const n = waypoints.length;
      this.messageEl.textContent = `Tap map to add waypoint (${n} pt${n === 1 ? '' : 's'})`;
      this.undoBtn.disabled = n === 0;
      this.clearBtn.disabled = n === 0;
    }
  }
}
