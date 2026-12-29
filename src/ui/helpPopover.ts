import { HELP_TOPICS, type HelpTopicId } from '../data';

const VIEWPORT_MARGIN_PX = 12;

let popoverEl: HTMLElement | null = null;
let activeAnchor: HTMLButtonElement | null = null;
let activeTopicId: HelpTopicId | null = null;
let openedAtMs = 0;
let listenersBound = false;

function ensurePopoverElement(): HTMLElement {
  if (popoverEl && popoverEl.isConnected) {
    return popoverEl;
  }
  const el = document.createElement('div');
  el.id = 'help-popover';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-live', 'polite');
  el.className =
    'tactical-surface rounded-xl border border-cyan-500/45 shadow-2xl shadow-black/75 p-3 space-y-1.5';
  document.body.append(el);
  popoverEl = el;
  bindGlobalDismissListeners();
  return el;
}

function bindGlobalDismissListeners(): void {
  if (listenersBound || typeof window === 'undefined') {
    return;
  }
  listenersBound = true;

  document.addEventListener('pointerdown', (event) => {
    if (!popoverEl || popoverEl.hidden) return;
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (popoverEl.contains(target)) return;
    if (activeAnchor && activeAnchor.contains(target)) return;
    closeHelpPopover();
  });

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && popoverEl && !popoverEl.hidden) {
      closeHelpPopover();
    }
  });

  // Auto-dismiss on any scroll (including inner sidebar/sheet scroll via capture) or resize
  // Ignore scroll events within 150 ms of opening so browser focus-scroll / scrollIntoView
  // triggered by tapping a `?` button near a scroll edge never immediately dismisses it.
  window.addEventListener(
    'scroll',
    () => {
      if (popoverEl && !popoverEl.hidden && performance.now() - openedAtMs > 150) {
        closeHelpPopover();
      }
    },
    { capture: true, passive: true },
  );

  window.addEventListener('resize', () => {
    if (popoverEl && !popoverEl.hidden) {
      closeHelpPopover();
    }
  });
}

export function isHelpPopoverOpen(): boolean {
  return Boolean(popoverEl && !popoverEl.hidden);
}

export function closeHelpPopover(): void {
  if (activeAnchor) {
    activeAnchor.setAttribute('aria-expanded', 'false');
    activeAnchor = null;
  }
  activeTopicId = null;
  if (popoverEl) {
    popoverEl.hidden = true;
  }
}

export function openHelpPopover(topicId: HelpTopicId, anchor: HTMLButtonElement): void {
  if (activeTopicId === topicId && activeAnchor === anchor && isHelpPopoverOpen()) {
    closeHelpPopover();
    return;
  }

  closeHelpPopover();
  const topic = HELP_TOPICS[topicId];
  const el = ensurePopoverElement();

  const header = document.createElement('div');
  header.className = 'flex items-start justify-between gap-2';

  const titleEl = document.createElement('div');
  titleEl.className = 'text-xs font-semibold text-cyan-200 leading-snug';
  titleEl.textContent = topic.title;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close help');
  closeBtn.className =
    'min-w-[24px] min-h-[24px] -mt-0.5 -mr-1 rounded text-slate-400 hover:text-white text-sm leading-none cursor-pointer shrink-0';
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeHelpPopover();
  });
  header.append(titleEl, closeBtn);

  const summaryEl = document.createElement('p');
  summaryEl.className = 'text-[11px] leading-relaxed text-slate-200';
  summaryEl.textContent = topic.summary;

  const impactEl = document.createElement('p');
  impactEl.className =
    'text-[11px] leading-relaxed text-emerald-200/95 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-2 py-1.5';
  impactEl.textContent = topic.impact;

  el.replaceChildren(header, summaryEl, impactEl);
  el.hidden = false;
  el.style.left = '12px';
  el.style.top = '12px';

  // Position smartly relative to anchor and clamp strictly inside viewport bounds
  const anchorRect = anchor.getBoundingClientRect();
  const popRect = el.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  const desiredLeft = anchorRect.left + anchorRect.width / 2 - popRect.width / 2;
  const clampedLeft = Math.max(
    VIEWPORT_MARGIN_PX,
    Math.min(vw - popRect.width - VIEWPORT_MARGIN_PX, desiredLeft),
  );

  const belowTop = anchorRect.bottom + 8;
  const aboveTop = anchorRect.top - popRect.height - 8;
  let top = belowTop;
  if (belowTop + popRect.height > vh - VIEWPORT_MARGIN_PX && aboveTop >= VIEWPORT_MARGIN_PX) {
    top = aboveTop;
  } else {
    top = Math.max(
      VIEWPORT_MARGIN_PX,
      Math.min(vh - popRect.height - VIEWPORT_MARGIN_PX, belowTop),
    );
  }

  el.style.left = `${Math.round(clampedLeft)}px`;
  el.style.top = `${Math.round(top)}px`;

  activeAnchor = anchor;
  activeTopicId = topicId;
  openedAtMs = performance.now();
  anchor.setAttribute('aria-expanded', 'true');
}

/**
 * Creates a compact accessible circular `?` help trigger button with click-propagation
 * isolation so it can be placed cleanly inside any header or clickable card.
 */
export function createHelpButton(
  topicId: HelpTopicId,
  scope?: 'desktop' | 'mobile',
): HTMLButtonElement {
  const topic = HELP_TOPICS[topicId];
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'help-btn';
  if (scope) {
    btn.id = `${scope}-help-${topicId}`;
  }
  btn.dataset['helpTopic'] = topicId;
  btn.setAttribute('aria-label', `Explain ${topic.title}`);
  btn.setAttribute('aria-expanded', 'false');
  btn.title = `About ${topic.title}`;

  const dot = document.createElement('span');
  dot.className = 'help-btn-dot';
  dot.textContent = '?';
  btn.append(dot);

  btn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openHelpPopover(topicId, btn);
  });

  return btn;
}
