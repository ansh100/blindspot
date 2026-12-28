import { isValidGeoPoint } from '../data';
import type { GeoPoint } from '../types';

export interface LocationResult {
  readonly label: string;
  readonly sublabel: string;
  readonly position: GeoPoint;
  readonly suggestedZoom: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Pure parser/validator for OpenStreetMap Nominatim search JSON payloads.
 */
export function parseNominatimResults(raw: unknown): LocationResult[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const results: LocationResult[] = [];
  for (const item of raw) {
    if (!isRecord(item)) {
      continue;
    }
    const lat = typeof item['lat'] === 'string' ? Number(item['lat']) : Number.NaN;
    const lng = typeof item['lon'] === 'string' ? Number(item['lon']) : Number.NaN;
    const displayName =
      typeof item['display_name'] === 'string' ? item['display_name'].trim() : '';

    if (!displayName || !isValidGeoPoint({ lat, lng })) {
      continue;
    }

    const parts = displayName.split(',').map((p) => p.trim()).filter(Boolean);
    const label = parts[0] ?? displayName;
    const sublabel = parts.slice(1, 3).join(', ');

    let suggestedZoom = 8;
    const bbox = item['boundingbox'];
    if (Array.isArray(bbox) && bbox.length === 4) {
      const s = Number(bbox[0]);
      const n = Number(bbox[1]);
      const w = Number(bbox[2]);
      const e = Number(bbox[3]);
      if ([s, n, w, e].every(Number.isFinite)) {
        const span = Math.max(Math.abs(n - s), Math.abs(e - w));
        if (span > 4) suggestedZoom = 5.5;
        else if (span > 1.5) suggestedZoom = 6.8;
        else if (span > 0.5) suggestedZoom = 8.0;
        else suggestedZoom = 9.2;
      }
    }

    results.push({
      label,
      sublabel,
      position: { lat, lng },
      suggestedZoom,
    });
  }

  return results;
}

const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const DEBOUNCE_MS = 450;
const FETCH_TIMEOUT_MS = 8000;

export interface LocationSearchCallbacks {
  readonly onSelectLocation: (result: LocationResult) => void;
}

/**
 * Lightweight free location search popover powered by OpenStreetMap Nominatim
 * with polite debouncing, request cancellation, in-memory cache, and silent error fallback.
 */
export class LocationSearchControl {
  readonly toggleButton: HTMLButtonElement;
  readonly popover: HTMLElement;
  private readonly inputEl: HTMLInputElement;
  private readonly statusEl: HTMLElement;
  private readonly resultsEl: HTMLElement;
  private readonly cache = new Map<string, readonly LocationResult[]>();
  private readonly callbacks: LocationSearchCallbacks;

  private isOpen = false;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private activeController: AbortController | null = null;
  private readonly handleDocumentKeydown: (event: KeyboardEvent) => void;

  constructor(callbacks: LocationSearchCallbacks) {
    this.callbacks = callbacks;

    this.toggleButton = document.createElement('button');
    this.toggleButton.id = 'toggle-search-btn';
    this.toggleButton.type = 'button';
    this.toggleButton.setAttribute('aria-label', 'Jump to location search');
    this.toggleButton.setAttribute('aria-expanded', 'false');
    this.toggleButton.title = 'Jump to any city or border';
    this.toggleButton.className =
      'tactical-surface pointer-events-auto min-h-[38px] md:min-h-[36px] px-2.5 rounded-lg text-[11px] font-medium tracking-wide transition-colors cursor-pointer text-slate-300 hover:text-white hover:bg-white/8 shadow-lg shadow-black/40 inline-flex items-center gap-1.5 whitespace-nowrap';
    this.toggleButton.innerHTML =
      '<svg viewBox="0 0 24 24" class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<circle cx="11" cy="11" r="7"/>' +
      '<path d="m20 20-3.5-3.5"/>' +
      '</svg>' +
      '<span>Search</span>';
    this.toggleButton.addEventListener('click', () => {
      this.setOpen(!this.isOpen);
    });

    this.popover = document.createElement('div');
    this.popover.id = 'location-search-popover';
    this.popover.hidden = true;
    this.popover.className =
      'tactical-surface fixed z-40 rounded-2xl shadow-2xl shadow-black/60 p-3 w-[calc(100vw-24px)] max-w-[340px] space-y-2 left-3 md:left-auto md:right-14';
    this.popover.style.top = 'calc(var(--top-bar-height) + var(--safe-top) + 56px)';

    const inputRow = document.createElement('div');
    inputRow.className = 'flex items-center gap-2';

    this.inputEl = document.createElement('input');
    this.inputEl.id = 'location-search-input';
    this.inputEl.type = 'search';
    this.inputEl.placeholder = 'Jump to city, peak, or border…';
    this.inputEl.autocomplete = 'off';
    this.inputEl.className =
      'flex-1 min-h-[42px] px-3 rounded-xl bg-slate-950/75 border border-slate-700/60 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500/60';
    this.inputEl.addEventListener('input', () => {
      this.scheduleSearch(this.inputEl.value);
    });

    const closeBtn = document.createElement('button');
    closeBtn.id = 'location-search-close-btn';
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close location search');
    closeBtn.textContent = 'Close';
    closeBtn.className =
      'min-h-[42px] px-3 rounded-xl text-[11px] font-medium text-slate-300 bg-slate-900/70 border border-slate-700/50 hover:text-white cursor-pointer shrink-0';
    closeBtn.addEventListener('click', () => {
      this.setOpen(false);
    });

    inputRow.append(this.inputEl, closeBtn);

    this.statusEl = document.createElement('div');
    this.statusEl.id = 'location-search-status';
    this.statusEl.className = 'text-[11px] text-slate-400 px-1';
    this.statusEl.textContent = 'Type at least 2 characters (OpenStreetMap Nominatim).';

    this.resultsEl = document.createElement('div');
    this.resultsEl.id = 'location-search-results';
    this.resultsEl.className = 'tactical-scroll max-h-56 overflow-y-auto space-y-1';

    this.popover.append(inputRow, this.statusEl, this.resultsEl);

    this.handleDocumentKeydown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && this.isOpen) {
        this.setOpen(false);
      }
    };
    document.addEventListener('keydown', this.handleDocumentKeydown);
  }

  setOpen(open: boolean): void {
    this.isOpen = open;
    this.popover.hidden = !open;
    this.toggleButton.setAttribute('aria-expanded', open ? 'true' : 'false');
    this.toggleButton.className = open
      ? 'tactical-surface pointer-events-auto min-h-[38px] md:min-h-[36px] px-2.5 rounded-lg text-[11px] font-medium tracking-wide transition-colors cursor-pointer text-emerald-300 border border-emerald-500/45 bg-emerald-500/12 shadow-lg shadow-black/40 inline-flex items-center gap-1.5 whitespace-nowrap'
      : 'tactical-surface pointer-events-auto min-h-[38px] md:min-h-[36px] px-2.5 rounded-lg text-[11px] font-medium tracking-wide transition-colors cursor-pointer text-slate-300 hover:text-white hover:bg-white/8 shadow-lg shadow-black/40 inline-flex items-center gap-1.5 whitespace-nowrap';

    if (open) {
      setTimeout(() => {
        this.inputEl.focus();
      }, 30);
    } else {
      this.cancelPending();
    }
  }

  private cancelPending(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.activeController) {
      this.activeController.abort();
      this.activeController = null;
    }
  }

  private scheduleSearch(rawQuery: string): void {
    this.cancelPending();
    const query = rawQuery.trim();
    if (query.length < 2) {
      this.resultsEl.replaceChildren();
      this.statusEl.textContent = 'Type at least 2 characters (OpenStreetMap Nominatim).';
      return;
    }

    const cacheKey = query.toLowerCase();
    const cached = this.cache.get(cacheKey);
    if (cached) {
      this.renderResults(cached, query);
      return;
    }

    this.statusEl.textContent = 'Searching…';
    this.debounceTimer = setTimeout(() => {
      void this.executeSearch(query, cacheKey);
    }, DEBOUNCE_MS);
  }

  private async executeSearch(query: string, cacheKey: string): Promise<void> {
    const controller = new AbortController();
    this.activeController = controller;
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, FETCH_TIMEOUT_MS);

    try {
      const url = `${NOMINATIM_ENDPOINT}?format=jsonv2&limit=5&q=${encodeURIComponent(query)}`;
      const response = await fetch(url, {
        mode: 'cors',
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
        },
      });
      if (!response.ok) {
        this.resultsEl.replaceChildren();
        this.statusEl.textContent = 'Location search temporarily unavailable — try again shortly.';
        return;
      }

      const payload: unknown = await response.json();
      const parsed = parseNominatimResults(payload);
      this.cache.set(cacheKey, parsed);
      if (this.activeController === controller) {
        this.renderResults(parsed, query);
      }
    } catch {
      if (controller.signal.aborted && this.activeController !== controller) {
        return;
      }
      this.resultsEl.replaceChildren();
      this.statusEl.textContent = 'Location search unavailable offline or blocked.';
    } finally {
      clearTimeout(timeoutId);
      if (this.activeController === controller) {
        this.activeController = null;
      }
    }
  }

  private renderResults(results: readonly LocationResult[], query: string): void {
    this.resultsEl.replaceChildren();
    if (results.length === 0) {
      this.statusEl.textContent = `No matches for "${query}".`;
      return;
    }

    this.statusEl.textContent = `${results.length} result${results.length === 1 ? '' : 's'}`;
    for (const item of results) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        'w-full min-h-[44px] text-left px-3 py-2 rounded-xl bg-slate-900/65 hover:bg-slate-800/80 border border-slate-700/40 hover:border-emerald-500/45 transition-colors cursor-pointer';
      btn.addEventListener('click', () => {
        this.callbacks.onSelectLocation(item);
        this.setOpen(false);
      });

      const title = document.createElement('div');
      title.className = 'text-xs font-semibold text-slate-100 truncate';
      title.textContent = item.label;

      const sub = document.createElement('div');
      sub.className = 'text-[10px] text-slate-400 truncate mt-0.5';
      sub.textContent = item.sublabel || `${item.position.lat.toFixed(3)}, ${item.position.lng.toFixed(3)}`;

      btn.append(title, sub);
      this.resultsEl.append(btn);
    }
  }

  destroy(): void {
    this.cancelPending();
    document.removeEventListener('keydown', this.handleDocumentKeydown);
  }
}
