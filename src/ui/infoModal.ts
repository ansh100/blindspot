/**
 * Modal explaining BlindSpot's open-source physics model, radar assumptions,
 * educational disclaimer, and map/DEM data attributions.
 */
export class PhysicsInfoModal {
  readonly element: HTMLElement;
  private readonly closeBtn: HTMLButtonElement;
  private openState = false;

  constructor() {
    this.element = document.createElement('div');
    this.element.id = 'info-modal-backdrop';
    this.element.hidden = true;
    this.element.className =
      'fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3';
    this.element.style.paddingTop = 'calc(var(--safe-top) + 12px)';
    this.element.style.paddingBottom = 'calc(var(--safe-bottom) + 12px)';

    const dialog = document.createElement('div');
    dialog.id = 'info-modal';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'info-modal-title');
    dialog.className =
      'tactical-surface tactical-scroll rounded-2xl max-w-lg w-full max-h-[84dvh] overflow-y-auto p-5 space-y-4 shadow-2xl shadow-black/70 border border-slate-600/40';

    const header = document.createElement('div');
    header.className = 'flex items-start justify-between gap-3 pb-3 border-b panel-divider';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'space-y-0.5';
    const kicker = document.createElement('div');
    kicker.className = 'text-[10px] font-semibold uppercase tracking-[0.16em] text-emerald-400';
    kicker.textContent = 'BLINDSPOT V1 · OPEN PHYSICS';
    const title = document.createElement('h2');
    title.id = 'info-modal-title';
    title.className = 'text-base font-semibold text-slate-100';
    title.textContent = 'Physics Model & Assumptions';
    titleWrap.append(kicker, title);

    this.closeBtn = document.createElement('button');
    this.closeBtn.id = 'info-modal-close-btn';
    this.closeBtn.type = 'button';
    this.closeBtn.setAttribute('aria-label', 'Close physics info modal');
    this.closeBtn.className =
      'min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-300 hover:text-white hover:bg-white/10 border border-slate-700/50 cursor-pointer shrink-0 transition-colors';
    this.closeBtn.innerHTML =
      '<svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">' +
      '<path d="M6 6l12 12M18 6L6 18"/>' +
      '</svg>';
    this.closeBtn.addEventListener('click', () => {
      this.close();
    });

    header.append(titleWrap, this.closeBtn);

    const list = document.createElement('div');
    list.className = 'space-y-2.5';

    const sections: readonly { readonly heading: string; readonly formula?: string; readonly body: string }[] = [
      {
        heading: '4/3-Earth Effective Radius (8,495 km)',
        formula: 'd ≈ 4.12 · (√h_r + √h_t) km   |   Δh ≈ d² / (2 · R_eff)',
        body: 'Models standard atmospheric refraction bending radar waves slightly over the geometric horizon using an effective Earth radius of 8,495 km.',
      },
      {
        heading: 'AWS Open Data Terrarium DEM',
        formula: 'elev (m) = (R·256 + G + B/256) − 32768',
        body: 'Elevation tiles are fetched via CORS and bilinearly interpolated inside a dedicated Web Worker (adaptive zoom z8–z10). 360° radial raycasting tracks maximum terrain elevation angle along every beam.',
      },
      {
        heading: 'Fourth-Root RCS Scaling (1.0 m² Ref)',
        formula: 'R_eff = min(R_max, R_ref · (σ / 1.0)^0.25)',
        body: 'Detection range shrinks or expands with the fourth root of target Radar Cross-Section relative to a 1.0 m² brochure reference. Ground clutter, jamming, and ducting are intentionally omitted.',
      },
      {
        heading: 'AGL vs. MSL Altitude Modes',
        body: 'AGL holds target height above local terrain (terrain-following flight). MSL holds constant altitude above sea level—so low MSL tracks can sit below mountain valleys.',
      },
      {
        heading: 'Attack Vector & SAM Intercept Timing',
        formula: 'lock_sec ≥ t_react + R_slant / v_missile',
        body: 'Routes reuse the exact same curvature, DEM raycast, sector, and RCS math. Re-masking behind a ridge resets a battery’s continuous lock timer to zero. AWACS provides look-down detection only (never fire-control lock).',
      },
    ];

    for (const item of sections) {
      const card = document.createElement('div');
      card.className = 'rounded-xl bg-slate-900/70 border border-slate-700/45 p-3 space-y-1';

      const heading = document.createElement('h3');
      heading.className = 'text-xs font-semibold text-slate-100';
      heading.textContent = item.heading;
      card.append(heading);

      if (item.formula) {
        const eq = document.createElement('div');
        eq.className =
          'font-mono-tabular text-[11px] text-cyan-300 bg-black/35 border border-cyan-500/20 rounded-md px-2 py-1 overflow-x-auto';
        eq.textContent = item.formula;
        card.append(eq);
      }

      const body = document.createElement('p');
      body.className = 'text-[11px] leading-relaxed text-slate-400';
      body.textContent = item.body;
      card.append(body);

      list.append(card);
    }

    const disclaimer = document.createElement('div');
    disclaimer.className = 'rounded-xl bg-amber-500/12 border border-amber-500/45 p-3 space-y-1';
    const dTitle = document.createElement('div');
    dTitle.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-amber-300';
    dTitle.textContent = 'Educational Disclaimer';
    const dText = document.createElement('p');
    dText.className = 'text-[11px] leading-relaxed text-amber-100';
    dText.textContent =
      'Unclassified educational physics model using open terrain data. Not for operational use.';
    disclaimer.append(dTitle, dText);

    const attrib = document.createElement('div');
    attrib.className = 'pt-2 border-t panel-divider flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400';
    attrib.innerHTML =
      '<span>Data: <strong class="text-slate-300 font-medium">OpenFreeMap</strong> · <strong class="text-slate-300 font-medium">OpenStreetMap</strong> · <strong class="text-slate-300 font-medium">AWS Open Data Terrain Tiles</strong></span>' +
      '<span class="font-mono-tabular text-slate-500">100% Client-Side</span>';

    dialog.append(header, list, disclaimer, attrib);
    this.element.append(dialog);

    this.element.addEventListener('click', (event) => {
      if (event.target === this.element) {
        this.close();
      }
    });
  }

  open(): void {
    this.openState = true;
    this.element.hidden = false;
    this.closeBtn.focus();
  }

  close(): void {
    this.openState = false;
    this.element.hidden = true;
  }

  isOpen(): boolean {
    return this.openState;
  }

  destroy(): void {
    this.element.remove();
  }
}
