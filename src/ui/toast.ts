export type ToastTone = 'success' | 'warning' | 'info';

export interface ToastAction {
  readonly label: string;
  readonly onClick: () => void;
}

export interface ToastShowOptions {
  readonly tone?: ToastTone;
  readonly durationMs?: number;
  readonly action?: ToastAction;
}

/**
 * Lightweight, non-blocking tactical notification banner positioned cleanly below the top bar.
 */
export class ToastBanner {
  readonly element: HTMLElement;
  private readonly messageEl: HTMLElement;
  private readonly actionBtn: HTMLButtonElement;
  private readonly closeBtn: HTMLButtonElement;
  private timerId: ReturnType<typeof setTimeout> | null = null;
  private currentAction: ToastAction | null = null;

  constructor() {
    this.element = document.createElement('div');
    this.element.id = 'toast-banner';
    this.element.setAttribute('role', 'status');
    this.element.setAttribute('aria-live', 'polite');
    this.element.hidden = true;
    this.element.className =
      'tactical-surface fixed left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 rounded-xl px-3.5 py-2 shadow-2xl shadow-black/60 max-w-[calc(100vw-24px)] text-xs font-medium';
    this.element.style.top = 'calc(var(--top-bar-height) + var(--safe-top) + 64px)';

    this.messageEl = document.createElement('span');
    this.messageEl.id = 'toast-message';
    this.messageEl.className = 'leading-snug';

    this.actionBtn = document.createElement('button');
    this.actionBtn.id = 'toast-action-btn';
    this.actionBtn.type = 'button';
    this.actionBtn.hidden = true;
    this.actionBtn.className =
      'min-h-[36px] px-2.5 rounded-lg text-[11px] font-semibold bg-white/10 hover:bg-white/20 text-slate-100 border border-white/15 cursor-pointer shrink-0 transition-colors';
    this.actionBtn.addEventListener('click', () => {
      const action = this.currentAction;
      this.hide();
      action?.onClick();
    });

    this.closeBtn = document.createElement('button');
    this.closeBtn.id = 'toast-close-btn';
    this.closeBtn.type = 'button';
    this.closeBtn.setAttribute('aria-label', 'Dismiss notification');
    this.closeBtn.textContent = '×';
    this.closeBtn.className =
      'min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer text-base leading-none shrink-0';
    this.closeBtn.addEventListener('click', () => {
      this.hide();
    });

    this.element.append(this.messageEl, this.actionBtn, this.closeBtn);
  }

  show(message: string, options?: ToastShowOptions): void {
    const tone: ToastTone = options?.tone ?? 'info';
    const durationMs = options?.durationMs ?? 3800;

    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }

    this.messageEl.textContent = message;

    const toneClasses =
      tone === 'success'
        ? 'border-emerald-500/50 text-emerald-200'
        : tone === 'warning'
          ? 'border-amber-500/55 text-amber-200'
          : 'border-cyan-500/45 text-cyan-100';

    this.element.className =
      `tactical-surface fixed left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 rounded-xl px-3.5 py-2 shadow-2xl shadow-black/60 max-w-[calc(100vw-24px)] text-xs font-medium ${toneClasses}`;

    if (options?.action) {
      this.currentAction = options.action;
      this.actionBtn.textContent = options.action.label;
      this.actionBtn.hidden = false;
    } else {
      this.currentAction = null;
      this.actionBtn.hidden = true;
    }

    this.element.hidden = false;

    if (durationMs > 0) {
      this.timerId = setTimeout(() => {
        this.hide();
      }, durationMs);
    }
  }

  hide(): void {
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.currentAction = null;
    this.actionBtn.hidden = true;
    this.element.hidden = true;
  }

  destroy(): void {
    this.hide();
    this.element.remove();
  }
}
