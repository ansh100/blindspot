import type { PathAnalysisResult, PathSampleState } from '../types';

export interface ProfileChartCallbacks {
  readonly onScrub: (progress01: number) => void;
  readonly onToggleOpen: () => void;
}

const PAD_LEFT = 46;
const PAD_RIGHT = 14;
const PAD_TOP = 24;
const PAD_BOTTOM = 24;

function colorForState(state: PathSampleState): string {
  if (state === 'locked') return '#ef4444';
  if (state === 'detected') return '#f59e0b';
  return '#bae6fd';
}

/**
 * Collapsible high-DPI 2D Terrain & Radar LOS Cross-Section bottom drawer
 * with bidirectional pointer drag/click scrubbing synchronized to the 3D map.
 */
export class ProfileChart {
  readonly drawerEl: HTMLElement;
  readonly togglePillEl: HTMLButtonElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly titleMetaEl: HTMLElement;
  private readonly apogeeBadgeEl: HTMLElement;
  private readonly verdictPillEl: HTMLElement;
  private readonly resizeObserver: ResizeObserver;
  private readonly callbacks: ProfileChartCallbacks;

  private analysis: PathAnalysisResult | null = null;
  private progress = 0;
  private isOpen = false;
  private isScrubbing = false;
  private desktopSidebarExpanded = true;

  constructor(callbacks: ProfileChartCallbacks) {
    this.callbacks = callbacks;

    // Compact toggle pill (shown when drawer is collapsed)
    this.togglePillEl = document.createElement('button');
    this.togglePillEl.id = 'toggle-profile-btn';
    this.togglePillEl.type = 'button';
    this.togglePillEl.setAttribute('aria-expanded', 'false');
    this.togglePillEl.className =
      'profile-toggle-pill tactical-surface font-mono-tabular fixed z-20 min-h-[38px] px-3 rounded-xl text-[11px] font-medium text-slate-200 hover:text-white border border-slate-600/45 shadow-lg shadow-black/50 inline-flex items-center gap-2 cursor-pointer';
    this.togglePillEl.innerHTML =
      '<span class="w-2 h-2 rounded-full bg-cyan-400"></span><span>2D Profile</span>';
    this.togglePillEl.addEventListener('click', () => {
      this.callbacks.onToggleOpen();
    });

    // Collapsible bottom cross-section drawer
    this.drawerEl = document.createElement('section');
    this.drawerEl.id = 'profile-drawer';
    this.drawerEl.setAttribute('aria-label', '2D Terrain and Radar Line-of-Sight Cross-Section');
    this.drawerEl.hidden = true;
    this.drawerEl.className =
      'profile-drawer tactical-surface fixed z-30 flex flex-col rounded-2xl shadow-2xl shadow-black/65 overflow-hidden border border-slate-700/55';

    const header = document.createElement('div');
    header.className =
      'flex items-center justify-between gap-2 px-3 py-1.5 border-b panel-divider bg-black/30 shrink-0';

    const leftMeta = document.createElement('div');
    leftMeta.className = 'flex items-center gap-2 min-w-0';

    const title = document.createElement('span');
    title.className = 'text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-300 shrink-0';
    title.textContent = '2D Terrain + LOS';

    this.verdictPillEl = document.createElement('span');
    this.verdictPillEl.id = 'profile-verdict-pill';
    this.verdictPillEl.className =
      'font-mono-tabular text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 truncate';

    this.apogeeBadgeEl = document.createElement('span');
    this.apogeeBadgeEl.id = 'profile-apogee-badge';
    this.apogeeBadgeEl.hidden = true;
    this.apogeeBadgeEl.className =
      'font-mono-tabular text-[10px] font-semibold px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200 border border-violet-400/45 shrink-0';

    this.titleMetaEl = document.createElement('span');
    this.titleMetaEl.className = 'hidden sm:inline font-mono-tabular text-[10px] text-slate-400 truncate';

    leftMeta.append(title, this.verdictPillEl, this.apogeeBadgeEl, this.titleMetaEl);

    const closeBtn = document.createElement('button');
    closeBtn.id = 'profile-close-btn';
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Collapse 2D profile chart');
    closeBtn.textContent = 'Hide';
    closeBtn.className =
      'min-h-[30px] px-2.5 rounded-lg text-[10px] font-medium text-slate-300 hover:text-white bg-slate-800/80 border border-slate-600/45 cursor-pointer shrink-0';
    closeBtn.addEventListener('click', () => {
      this.callbacks.onToggleOpen();
    });

    header.append(leftMeta, closeBtn);

    const canvasWrap = document.createElement('div');
    canvasWrap.className = 'relative flex-1 w-full min-h-0';

    this.canvas = document.createElement('canvas');
    this.canvas.id = 'profile-chart-canvas';
    this.canvas.className = 'w-full h-full block cursor-ew-resize touch-none';
    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to acquire 2D context for ProfileChart');
    }
    this.ctx = ctx;

    canvasWrap.append(this.canvas);
    this.drawerEl.append(header, canvasWrap);

    this.bindScrubbing();

    this.resizeObserver = new ResizeObserver(() => {
      if (this.isOpen) {
        this.draw();
      }
    });
    this.resizeObserver.observe(canvasWrap);

    window.addEventListener('resize', this.syncDesktopPosition);
    this.syncDesktopPosition();
  }

  private readonly syncDesktopPosition = (): void => {
    const isDesktop = window.matchMedia('(min-width: 768px)').matches;
    if (isDesktop) {
      const leftPx = this.desktopSidebarExpanded ? '364px' : '12px';
      this.drawerEl.style.left = leftPx;
      this.drawerEl.style.right = '12px';
      this.togglePillEl.style.left = leftPx;
    } else {
      this.drawerEl.style.left = '8px';
      this.drawerEl.style.right = '8px';
      this.togglePillEl.style.left = '12px';
    }
  };

  setDesktopSidebarExpanded(expanded: boolean): void {
    this.desktopSidebarExpanded = expanded;
    this.syncDesktopPosition();
  }

  private bindScrubbing(): void {
    const scrubFromEvent = (event: PointerEvent): void => {
      const rect = this.canvas.getBoundingClientRect();
      const plotW = Math.max(1, rect.width - PAD_LEFT - PAD_RIGHT);
      const localX = event.clientX - rect.left - PAD_LEFT;
      const nextProgress = Math.min(1, Math.max(0, localX / plotW));
      this.callbacks.onScrub(nextProgress);
    };

    this.canvas.addEventListener('pointerdown', (event: PointerEvent) => {
      if (!this.analysis || this.analysis.samples.length < 2) return;
      this.isScrubbing = true;
      this.canvas.setPointerCapture(event.pointerId);
      scrubFromEvent(event);
    });

    this.canvas.addEventListener('pointermove', (event: PointerEvent) => {
      if (!this.isScrubbing) return;
      scrubFromEvent(event);
    });

    const stopScrub = (event: PointerEvent): void => {
      if (!this.isScrubbing) return;
      this.isScrubbing = false;
      if (this.canvas.hasPointerCapture(event.pointerId)) {
        this.canvas.releasePointerCapture(event.pointerId);
      }
    };

    this.canvas.addEventListener('pointerup', stopScrub);
    this.canvas.addEventListener('pointercancel', stopScrub);
  }

  update(analysis: PathAnalysisResult | null, progress01: number, open: boolean): void {
    this.analysis = analysis;
    this.progress = progress01;
    this.isOpen = open;

    this.drawerEl.hidden = !open;
    this.togglePillEl.hidden = open;
    this.togglePillEl.setAttribute('aria-expanded', open ? 'true' : 'false');

    const verdict = analysis?.verdict ?? null;
    if (verdict) {
      const dotColor =
        verdict.level === 'intercepted'
          ? 'bg-red-400'
          : verdict.level === 'marginal'
            ? 'bg-amber-400'
            : 'bg-emerald-400';
      this.togglePillEl.innerHTML = `<span class="w-2 h-2 rounded-full ${dotColor}"></span><span>2D Profile</span>`;

      this.verdictPillEl.textContent = verdict.label;
      this.verdictPillEl.className =
        verdict.level === 'intercepted'
          ? 'font-mono-tabular text-[10px] font-semibold px-1.5 py-0.5 rounded bg-red-500/20 text-red-200 truncate'
          : verdict.level === 'marginal'
            ? 'font-mono-tabular text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 truncate'
            : 'font-mono-tabular text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 truncate';
      const demTag = analysis?.routeDemZoom ? `DEM z${analysis.routeDemZoom} · ` : '';
      const isBallistic =
        analysis?.flightProfile === 'ballistic' || analysis?.flightProfile === 'quasi_ballistic';
      if (isBallistic && analysis?.apogeeMetersMsl) {
        const apogeeKm = Math.round(analysis.apogeeMetersMsl / 1000);
        const mach = ((analysis.peakReentrySpeedMps ?? 0) / 340).toFixed(1);
        this.apogeeBadgeEl.hidden = false;
        this.apogeeBadgeEl.textContent = `▲ APOGEE ${apogeeKm} km · M${mach}`;
      } else {
        this.apogeeBadgeEl.hidden = true;
        this.apogeeBadgeEl.textContent = '';
      }
      this.titleMetaEl.textContent = `${demTag}${analysis?.totalDistanceKm.toFixed(0) ?? 0} km · drag chart to scrub`;
    } else {
      this.togglePillEl.innerHTML =
        '<span class="w-2 h-2 rounded-full bg-slate-500"></span><span>2D Profile</span>';
      this.verdictPillEl.textContent = 'NO ROUTE';
      this.verdictPillEl.className =
        'font-mono-tabular text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-800 text-slate-400';
      this.apogeeBadgeEl.hidden = true;
      this.apogeeBadgeEl.textContent = '';
      this.titleMetaEl.textContent = '';
    }

    if (open) {
      this.draw();
    }
  }

  setProgress(progress01: number): void {
    this.progress = progress01;
    if (this.isOpen) {
      this.draw();
    }
  }

  private draw(): void {
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(100, rect.width);
    const cssH = Math.max(80, rect.height);
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    const pixelW = Math.round(cssW * dpr);
    const pixelH = Math.round(cssH * dpr);
    if (this.canvas.width !== pixelW || this.canvas.height !== pixelH) {
      this.canvas.width = pixelW;
      this.canvas.height = pixelH;
    }

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // Subtle dark canvas backdrop
    ctx.fillStyle = '#090d13';
    ctx.fillRect(0, 0, cssW, cssH);

    const samples = this.analysis?.samples ?? [];
    if (samples.length < 2 || !this.analysis) {
      ctx.fillStyle = '#64748b';
      ctx.font = '12px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Plot at least 2 waypoints to inspect terrain & radar LOS.', cssW / 2, cssH / 2);
      return;
    }

    const plotW = Math.max(20, cssW - PAD_LEFT - PAD_RIGHT);
    const plotH = Math.max(20, cssH - PAD_TOP - PAD_BOTTOM);

    // Determine Y elevation range primarily from terrain + threat altitude so extreme 20 km
    // loft arcs never compress ridges or low-altitude cruise missiles into the bottom pixels.
    let minElev = Number.POSITIVE_INFINITY;
    let threatAndTerrainMax = Number.NEGATIVE_INFINITY;
    for (const s of samples) {
      if (s.terrainElevationM < minElev) minElev = s.terrainElevationM;
      if (s.terrainElevationM > threatAndTerrainMax) threatAndTerrainMax = s.terrainElevationM;
      if (s.targetAltitudeMsl < minElev) minElev = s.targetAltitudeMsl;
      if (s.targetAltitudeMsl > threatAndTerrainMax) threatAndTerrainMax = s.targetAltitudeMsl;
    }

    const flights = this.analysis.interceptorFlights ?? [];
    let maxLoftApex = threatAndTerrainMax;
    for (const fl of flights) {
      for (const pt of fl.track) {
        if (pt.altitudeMsl > maxLoftApex) {
          maxLoftApex = pt.altitudeMsl;
        }
      }
    }

    const isBallistic =
      this.analysis.flightProfile === 'ballistic' ||
      this.analysis.flightProfile === 'quasi_ballistic' ||
      (this.analysis.apogeeMetersMsl ?? 0) > 22_000;

    let yMin: number;
    let yMax: number;
    if (isBallistic) {
      yMin = 0;
      const peakM = Math.max(threatAndTerrainMax, this.analysis.apogeeMetersMsl ?? 0, maxLoftApex);
      yMax = Math.max(60_000, Math.ceil((peakM * 1.18) / 20_000) * 20_000);
    } else {
      yMin = Math.min(0, Math.floor((minElev - 150) / 500) * 500);
      const baseYMax = Math.max(
        yMin + 1000,
        threatAndTerrainMax + Math.max(300, (threatAndTerrainMax - yMin) * 0.18),
      );
      const yMaxWithLoftCap =
        maxLoftApex > baseYMax
          ? Math.min(
              maxLoftApex + 400,
              Math.max(baseYMax * 1.6, threatAndTerrainMax + 6000),
            )
          : baseYMax;
      yMax = Math.ceil(yMaxWithLoftCap / 500) * 500;
    }
    const totalDistKm = Math.max(0.001, this.analysis.totalDistanceKm);
    const currentTimeSec =
      Math.min(1, Math.max(0, this.progress)) * this.analysis.totalDurationSec;

    const xOf = (distKm: number): number => PAD_LEFT + (distKm / totalDistKm) * plotW;
    const yOf = (elevM: number): number =>
      PAD_TOP + plotH - ((elevM - yMin) / Math.max(1, yMax - yMin)) * plotH;

    // Shaded Upper-Tier Exo/Endo BMD Band (15 km – 150 km) when ballistic scale is active
    if (isBallistic) {
      const bandTopY = yOf(Math.min(yMax, 150_000));
      const bandBotY = yOf(Math.min(yMax, 15_000));
      if (bandBotY > bandTopY) {
        ctx.fillStyle = 'rgba(139, 92, 246, 0.09)';
        ctx.fillRect(PAD_LEFT, bandTopY, plotW, bandBotY - bandTopY);
      }
      ctx.save();
      ctx.strokeStyle = 'rgba(167, 139, 250, 0.35)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.font = '600 8.5px "JetBrains Mono", monospace';
      ctx.fillStyle = 'rgba(196, 181, 253, 0.72)';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      for (const floor of [
        { altM: 15_000, lbl: '15km ENDO BMD' },
        { altM: 40_000, lbl: '40km EXO BMD' },
      ]) {
        if (floor.altM < yMax * 0.92) {
          const fy = yOf(floor.altM);
          ctx.beginPath();
          ctx.moveTo(PAD_LEFT, fy);
          ctx.lineTo(PAD_LEFT + plotW, fy);
          ctx.stroke();
          ctx.fillText(floor.lbl, PAD_LEFT + plotW - 4, fy - 2);
        }
      }
      ctx.restore();
    }

    // Horizontal gridlines & Y elevation labels
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    const yTicks = isBallistic ? 4 : 3;
    for (let i = 0; i <= yTicks; i++) {
      const val = yMin + (i / yTicks) * (yMax - yMin);
      const y = yOf(val);
      ctx.beginPath();
      ctx.moveTo(PAD_LEFT, y);
      ctx.lineTo(PAD_LEFT + plotW, y);
      ctx.stroke();
      const label =
        yMax >= 30_000
          ? `${Math.round(val / 1000)}km`
          : val >= 1000
            ? `${(val / 1000).toFixed(1)}k`
            : `${Math.round(val)}m`;
      ctx.fillText(label, PAD_LEFT - 6, y);
    }

    // Distance X axis labels
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const xTicks = cssW < 420 ? 3 : 5;
    for (let i = 0; i <= xTicks; i++) {
      const dist = (i / xTicks) * totalDistKm;
      const x = xOf(dist);
      ctx.fillText(`${Math.round(dist)}km`, x, PAD_TOP + plotH + 6);
    }

    // Filled terrain silhouette (actual DEM meters along route)
    ctx.beginPath();
    ctx.moveTo(xOf(samples[0]?.distanceKm ?? 0), PAD_TOP + plotH);
    for (const s of samples) {
      ctx.lineTo(xOf(s.distanceKm), yOf(s.terrainElevationM));
    }
    ctx.lineTo(xOf(samples[samples.length - 1]?.distanceKm ?? totalDistKm), PAD_TOP + plotH);
    ctx.closePath();

    const terrainGrad = ctx.createLinearGradient(0, PAD_TOP, 0, PAD_TOP + plotH);
    terrainGrad.addColorStop(0, 'rgba(71, 85, 105, 0.72)');
    terrainGrad.addColorStop(1, 'rgba(15, 23, 42, 0.94)');
    ctx.fillStyle = terrainGrad;
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      if (!s) continue;
      const x = xOf(s.distanceKm);
      const y = yOf(s.terrainElevationM);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // Clipped plot region for radar LOS floor, threat track, and lofted interceptor arcs
    ctx.save();
    ctx.beginPath();
    ctx.rect(PAD_LEFT, PAD_TOP, plotW, plotH);
    ctx.clip();

    ctx.strokeStyle = 'rgba(34, 211, 238, 0.42)';
    ctx.lineWidth = 1.1;
    ctx.setLineDash([3, 3]);
    let inFloor = false;
    ctx.beginPath();
    for (const s of samples) {
      if (s.minVisibleAltitudeMsl === null) {
        inFloor = false;
        continue;
      }
      const x = xOf(s.distanceKm);
      const y = yOf(Math.min(yMax, s.minVisibleAltitudeMsl));
      if (!inFloor) {
        ctx.moveTo(x, y);
        inFloor = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Color-coded threat altitude track (undetected / detected / locked)
    const destroyedTime = this.analysis.threatDestroyedTimeSec;
    for (let i = 0; i < samples.length - 1; i++) {
      const a = samples[i];
      const b = samples[i + 1];
      if (!a || !b) continue;
      const afterKill = destroyedTime !== null && a.timeSec > destroyedTime;
      ctx.beginPath();
      ctx.moveTo(xOf(a.distanceKm), yOf(a.targetAltitudeMsl));
      ctx.lineTo(xOf(b.distanceKm), yOf(b.targetAltitudeMsl));
      ctx.strokeStyle = afterKill ? 'rgba(148, 163, 184, 0.28)' : colorForState(a.state);
      ctx.lineWidth = afterKill ? 1.4 : a.state === 'locked' ? 2.8 : 2.2;
      if (a.state === 'undetected' || afterKill) {
        ctx.setLineDash([4, 3]);
      } else {
        ctx.setLineDash([]);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Lofted SAM Interceptor trajectories overlaid directly onto the 2D cross-section
    const loftCallouts: { readonly x: number; readonly altKm: number }[] = [];
    for (const fl of flights) {
      const pts = fl.track;
      if (pts.length < 2) continue;

      let peakAltM = -Infinity;
      let peakDistKm = pts[0]?.routeDistanceKm ?? 0;

      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        if (!a || !b) continue;
        if (a.altitudeMsl > peakAltM) {
          peakAltM = a.altitudeMsl;
          peakDistKm = a.routeDistanceKm;
        }
        const phaseColor =
          b.phase === 'terminal_active' || b.phase === 'impact'
            ? '#fb923c'
            : b.phase === 'ballistic_lost'
              ? 'rgba(148, 163, 184, 0.65)'
              : '#38bdf8';

        ctx.beginPath();
        ctx.moveTo(xOf(a.routeDistanceKm), yOf(a.altitudeMsl));
        ctx.lineTo(xOf(b.routeDistanceKm), yOf(b.altitudeMsl));
        ctx.strokeStyle = phaseColor;
        ctx.lineWidth = b.phase === 'terminal_active' ? 2.3 : 1.7;
        if (b.phase === 'ballistic_lost') {
          ctx.setLineDash([3, 3]);
        } else {
          ctx.setLineDash([]);
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);

      if (peakAltM > yMax) {
        loftCallouts.push({ x: xOf(peakDistKm), altKm: peakAltM / 1000 });
      }

      // LAUNCH dot
      const launchPt = pts[0];
      if (launchPt) {
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(xOf(launchPt.routeDistanceKm), yOf(launchPt.altitudeMsl), 3, 0, Math.PI * 2);
        ctx.fill();
      }

      // PITBULL handover dot
      if (fl.pitbullTimeSec !== null) {
        const pbPt = pts.find((p) => p.phase === 'terminal_active');
        if (pbPt) {
          const px = xOf(pbPt.routeDistanceKm);
          const py = Math.max(PAD_TOP + 6, yOf(pbPt.altitudeMsl));
          ctx.fillStyle = '#fb923c';
          ctx.beginPath();
          ctx.arc(px, py, 3.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#0b0f14';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      // Live airborne interceptor position dot synchronized with playback scrubber
      if (currentTimeSec >= fl.launchTimeSec && currentTimeSec <= fl.endTimeSec) {
        let mIdx = 0;
        for (let i = 0; i < pts.length - 1; i++) {
          if ((pts[i + 1]?.timeSec ?? 0) >= currentTimeSec) {
            mIdx = i;
            break;
          }
          mIdx = i;
        }
        const p0 = pts[mIdx];
        const p1 = pts[Math.min(pts.length - 1, mIdx + 1)];
        if (p0 && p1) {
          const span = Math.max(1e-5, p1.timeSec - p0.timeSec);
          const frac = Math.min(1, Math.max(0, (currentTimeSec - p0.timeSec) / span));
          const mDist = p0.routeDistanceKm + (p1.routeDistanceKm - p0.routeDistanceKm) * frac;
          const mAlt = p0.altitudeMsl + (p1.altitudeMsl - p0.altitudeMsl) * frac;
          const mx = xOf(mDist);
          const my = Math.max(PAD_TOP + 4, yOf(mAlt));
          ctx.fillStyle =
            p1.phase === 'terminal_active' ? '#fb923c' : p1.phase === 'ballistic_lost' ? '#94a3b8' : '#7dd3fc';
          ctx.beginPath();
          ctx.arc(mx, my, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#0b0f14';
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
      }
    }

    ctx.restore();

    // Ballistic Apogee peak callout badge directly above the crest
    if (isBallistic && samples.length >= 2) {
      let peakSample = samples[0]!;
      for (const s of samples) {
        if (s.targetAltitudeMsl > peakSample.targetAltitudeMsl) {
          peakSample = s;
        }
      }
      const apogeeKm = Math.round(peakSample.targetAltitudeMsl / 1000);
      const apLabel = `▲ APOGEE ${apogeeKm} km`;
      ctx.save();
      ctx.font = '600 9px "JetBrains Mono", monospace';
      const w = ctx.measureText(apLabel).width + 8;
      const px = xOf(peakSample.distanceKm);
      const py = yOf(peakSample.targetAltitudeMsl);
      const bx = Math.min(PAD_LEFT + plotW - w - 2, Math.max(PAD_LEFT + 2, px - w / 2));
      const by = Math.max(PAD_TOP + 2, py - 18);
      ctx.fillStyle = 'rgba(76, 29, 149, 0.88)';
      ctx.strokeStyle = 'rgba(167, 139, 250, 0.8)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, w, 14, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ede9fe';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(apLabel, bx + 4, by + 7);
      ctx.restore();
    }

    // Clipped extreme-loft peak badges pinned cleanly at top border (LOFT XX.X km)
    for (const loft of loftCallouts.slice(0, 2)) {
      ctx.save();
      const label = `▲ LOFT ${loft.altKm.toFixed(1)} km`;
      ctx.font = '600 9px "JetBrains Mono", monospace';
      const w = ctx.measureText(label).width + 8;
      const bx = Math.min(PAD_LEFT + plotW - w - 2, Math.max(PAD_LEFT + 2, loft.x - w / 2));
      const by = PAD_TOP + 2;
      ctx.fillStyle = 'rgba(12, 74, 110, 0.9)';
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.7)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, w, 14, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#bae6fd';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + 4, by + 7);
      ctx.restore();
    }

    // Vertical callout pins for First Detection, Pitbull & Intercept
    const drawPin = (distKm: number, color: string, label: string, alignRightOffset: number): void => {
      const x = xOf(distKm);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.25;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(x, PAD_TOP);
      ctx.lineTo(x, PAD_TOP + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = color;
      ctx.font = '600 9px "JetBrains Mono", monospace';
      const nearRight = x > PAD_LEFT + plotW - 76;
      ctx.textAlign = nearRight ? 'right' : 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(label, x + (nearRight ? -4 : 4), PAD_TOP + 2 + alignRightOffset);
      ctx.restore();
    };

    const { verdict } = this.analysis;
    if (verdict.firstDetectionKm !== null) {
      drawPin(verdict.firstDetectionKm, '#f59e0b', `1ST DETECT ${verdict.firstDetectionKm.toFixed(0)}km`, 0);
    }
    const primaryPitbullFlight = flights.find((f) => f.pitbullTimeSec !== null);
    const pitbullPt = primaryPitbullFlight?.track.find((p) => p.phase === 'terminal_active');
    if (pitbullPt) {
      drawPin(pitbullPt.routeDistanceKm, '#fb923c', `PITBULL`, 12);
    }
    if (verdict.interceptKm !== null) {
      const yOffset =
        verdict.firstDetectionKm !== null && Math.abs(verdict.interceptKm - verdict.firstDetectionKm) < totalDistKm * 0.2
          ? 24
          : 0;
      const isLate = verdict.interceptInsideKeepOut === true;
      drawPin(
        verdict.interceptKm,
        isLate ? '#f59e0b' : '#ef4444',
        isLate
          ? `LATE HIT ${verdict.interceptDistToTargetKm?.toFixed(1) ?? verdict.interceptKm.toFixed(0)}km (KO)`
          : `INTERCEPT ${verdict.interceptKm.toFixed(0)}km`,
        yOffset,
      );
    }

    // Live interactive scrubber cursor (time-indexed for variable-speed ballistic profiles)
    const clampedP = Math.min(1, Math.max(0, this.progress));
    let cursorSample = samples[Math.min(samples.length - 1, Math.round(clampedP * (samples.length - 1)))];
    if (isBallistic && samples.length >= 2) {
      let lo = 0;
      let hi = samples.length - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if ((samples[mid]?.timeSec ?? 0) <= currentTimeSec) lo = mid;
        else hi = mid;
      }
      cursorSample = samples[lo];
    }
    if (cursorSample) {
      const cx = xOf(cursorSample.distanceKm);
      const cy = yOf(cursorSample.targetAltitudeMsl);

      ctx.strokeStyle = 'rgba(241, 245, 249, 0.7)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cx, PAD_TOP);
      ctx.lineTo(cx, PAD_TOP + plotH);
      ctx.stroke();

      ctx.fillStyle = colorForState(cursorSample.state);
      ctx.beginPath();
      ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0b0f14';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  destroy(): void {
    this.resizeObserver.disconnect();
    window.removeEventListener('resize', this.syncDesktopPosition);
  }
}
