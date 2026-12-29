/**
 * Modal explaining BlindSpot V2.1's complete open-source physics, RF propagation,
 * active 3D ENU kill chain, EW/SEAD/C2 survivability, Operations Research engine,
 * Live Multi-Payload Salvo Playback, and Global Faction-Locked IADS model,
 * plus unclassified educational disclaimer and open data attributions.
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
      'tactical-surface tactical-scroll rounded-2xl max-w-xl w-full max-h-[86dvh] overflow-y-auto p-4 sm:p-5 space-y-3.5 shadow-2xl shadow-black/70 border border-slate-600/40';

    const header = document.createElement('div');
    header.className = 'flex items-start justify-between gap-3 pb-3 border-b panel-divider';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'space-y-0.5 min-w-0';
    const kicker = document.createElement('div');
    kicker.className = 'text-[10px] font-semibold uppercase tracking-[0.16em] text-emerald-400';
    kicker.textContent = 'BLINDSPOT V2.1 · OPEN PHYSICS & OR ENGINE';
    const title = document.createElement('h2');
    title.id = 'info-modal-title';
    title.className = 'text-base font-semibold text-slate-100';
    title.textContent = 'Physics Model & Methodology';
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

    const sections: readonly {
      readonly heading: string;
      readonly formula?: string;
      readonly body: string;
      readonly accent: string;
    }[] = [
      {
        heading: '1. Terrain & RF Propagation',
        formula:
          'R_eff = 8,495 km (k=4/3) | 12,742 km (Duct k=2.0) | ν = h·√(2(d₁+d₂)/(λ·d₁d₂))',
        body: 'Decodes AWS Open Data Terrarium DEM tiles off-thread in a Web Worker using adaptive z8–z10 polar viewsheds and a hybrid z11 (~75 m) 1D route strip. Applies Standard 4/3-Earth or Maritime Ducting (k=2.0) RF refraction, Monsoon Rain band attenuation (VHF 1.0×, S 0.97×, C 0.90×, X 0.78×), ITU-R P.526 Bullington knife-edge ridge diffraction, and ground-radar overhead Cone of Silence (75°–82°; 90° AWACS).',
        accent: 'text-emerald-300',
      },
      {
        heading: '2. Target Signature, Aspect RCS & Doppler Clutter',
        formula: 'R_eff = R_ref · (σ(θ, band) / 1.0)^0.25   |   MDV = 25 m/s overland (<1.5 km AGL)',
        body: 'Combines 4th-root RCS range scaling with C¹-smooth 3-zone aspect RCS (nose / beam / tail) and VHF stealth resonance (e.g. 25× on stealth jets), so flanking a radar or deploying VHF EWRs breaks head-on stealth. Overland low-altitude threats flying perpendicular near zero radial closing velocity (<25 m/s) incur smooth Pulse-Doppler ground-clutter notching (skipped by non-Doppler VHF EWRs).',
        accent: 'text-cyan-300',
      },
      {
        heading: '3. Active 3D ENU Kill Chain & Keep-Out',
        formula: 'ρ(h) = e^(−h/8500)   |   a_cmd = N·(v_c × Ω) ≤ 30G   |   Keep-Out: 2.5 km / 15–30 km',
        body: 'Runs 4.0 s scan updates with 2-of-3 firm track initiation and 12 s Kalman coasting behind narrow ridges. Interceptors fly 3D ENU boost-coast kinematics (with dual-pulse sustain and stratospheric lofting >35 km), Pure 3D Proportional Navigation (30 G clamp), and analytic sub-step CPA. Models ARH Pitbull handover vs. TVM/SARH ballistic_lost when ground illumination breaks, high-G fighter maneuvering NEZ penalties, and Threat-Aware Keep-Out (2.5 km terminal debris vs. 15–30 km manned standoff).',
        accent: 'text-amber-300',
      },
      {
        heading: '4. EW Jamming, EMCON Ambush, SEAD & IACCS C2',
        formula: 'SOJ: Main ±12° (0.32–0.58×) · Side (0.70–0.88×)   |   EMCON ≤65% + 45s Blink',
        body: 'Evaluates DEM terrain-shielded Standoff Jamming (SOJ) with monotonic S/J burn-through by power, range, and band ECCM plus manned-aircraft SPJ (~20% loss). Ground SAMs in Skynet-style EMCON Ambush remain RF-silent outside 65% engagement range when cued by EWR/AWACS, immune to SEAD ARM lock until pop-up (+3 s warm-up), and execute 45 s EMCON Blinks (0.35× ARM Pk). Explicit IACCS C2 nodes (280 km multi-hop datalink) enforce cooperative cueing graphs and force autonomous fallback if suppressed by TOT-synchronized SEAD waves.',
        accent: 'text-fuchsia-300',
      },
      {
        heading: '5. Operations Research & Multi-Axis Workbench',
        formula: 'Mulberry32 Seeded MC (100–1,000t) · 95% Wilson CI · 1–4 Axis TOT · CRN Sweeps',
        body: 'Executes seeded Monte Carlo raids across 1–4 TOT-synchronized attack axes sharing SAM channels, magazines, and sector azimuths, with common-mode salvo failure caps and 8% BDA error. Includes a 360° Threat-Axis Vulnerability Rose, Terrain Gap-Filler Site Optimizer, Common Random Numbers (CRN) sensitivity sweeps (Altitude AGL, Salvo, RCS), same-seed A/B layout diffing, local Scenario Library, and CSV / JSON / RFC 7946 GeoJSON exports.',
        accent: 'text-indigo-300',
      },
      {
        heading: '6. Live Multi-Payload Salvo Playback & Display Modes',
        formula: '1–12 Payloads + 0–4 Decoys · dt=0.5s 3D PN · ARH Pitbull Release · Seeded Pk',
        body: 'Simulates deterministic 1–12 weapon + 0–4 decoy waves across 1–4 TOT-synchronized corridors against the live shared SAM battery pool. Runs high-precision dt = 0.5 s 3D ENU Proportional Navigation flyouts with on-route sub-step CPA, ARH Pitbull fire-control channel release, chronological outer-to-inner tier fallback, and Mulberry32 seeded Pk + common-mode failure rolls. Pair with Clean Map or Cinematic HUD modes for uncluttered live playback.',
        accent: 'text-sky-300',
      },
      {
        heading: '7. Global Theaters, Reversed Strikes & Faction-Locked IADS',
        formula: '11 Theaters · 54 Sites · 22 SAM/Sensor Presets · 5 Factions · 22 ? Help Popovers',
        body: 'Spans 11 theaters across Defending India, India → Pakistan, India → China/Tibet, Taiwan Strait, Eastern Europe, Black Sea, and Persian Gulf, with 22 radar/SAM presets across 5 operator factions (India, Pakistan, China/PLA, NATO, Russia). Strict defender faction locking prevents cross-border arsenal mismatches across placement, Quick-Deploy templates, and Gap-Filler optimization, with an optional Sandbox Unlock toggle and 22 contextual ? info popovers.',
        accent: 'text-lime-300',
      },
    ];

    for (const item of sections) {
      const card = document.createElement('div');
      card.className = 'rounded-xl bg-slate-900/75 border border-slate-700/45 p-3 space-y-1.5';

      const heading = document.createElement('h3');
      heading.className = `text-xs font-semibold ${item.accent}`;
      heading.textContent = item.heading;
      card.append(heading);

      if (item.formula) {
        const eq = document.createElement('div');
        eq.className =
          'font-mono-tabular text-[10px] sm:text-[11px] text-slate-200 bg-black/40 border border-slate-700/50 rounded-md px-2 py-1 overflow-x-auto whitespace-nowrap';
        eq.textContent = item.formula;
        card.append(eq);
      }

      const body = document.createElement('p');
      body.className = 'text-[11px] leading-relaxed text-slate-300';
      body.textContent = item.body;
      card.append(body);

      list.append(card);
    }

    const disclaimer = document.createElement('div');
    disclaimer.className = 'rounded-xl bg-amber-500/12 border border-amber-500/45 p-3 space-y-1';
    const dTitle = document.createElement('div');
    dTitle.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-amber-300';
    dTitle.textContent = 'Educational & Open-Source Disclaimer';
    const dText = document.createElement('p');
    dText.className = 'text-[11px] leading-relaxed text-amber-100';
    dText.textContent =
      'Unclassified educational physics & operations research model using nominal open-source parameters and public elevation data. Intended strictly for brochure-vs.-terrain intuition and methodology demonstration—not for operational planning.';
    disclaimer.append(dTitle, dText);

    const attrib = document.createElement('div');
    attrib.className =
      'pt-2 border-t panel-divider flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400';
    attrib.innerHTML =
      '<span>Data: <strong class="text-slate-300 font-medium">OpenFreeMap</strong> · <strong class="text-slate-300 font-medium">OpenStreetMap</strong> · <strong class="text-slate-300 font-medium">AWS Terrarium DEM</strong> · <strong class="text-slate-300 font-medium">Nominatim</strong></span>' +
      '<span class="font-mono-tabular text-slate-500">v2.1.0 · 100% Client-Side</span>';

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
