import type { SensitivitySweepPoint, SensitivitySweepResult } from '../types';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function formatPointReadout(pt: SensitivitySweepPoint): string {
  const cer = pt.costExchangeRatio !== null ? `${pt.costExchangeRatio.toFixed(2)}:1` : '—';
  const sup = pt.radarsSuppressedMean > 0 ? ` · ${pt.radarsSuppressedMean.toFixed(2)} sup` : '';
  return `${pt.label} → Pen ${pt.penetrationRatePct.toFixed(0)}% (CI ${pt.penetrationCi95.lowerPct.toFixed(0)}–${pt.penetrationCi95.upperPct.toFixed(0)}%) · MK ${pt.missionKillRatePct.toFixed(0)}% · ${pt.meanInterceptorsFired.toFixed(1)} rds · CER ${cer}${sup}`;
}

/**
 * Renders a responsive, interactive SVG Sensitivity Sweep line chart plotting
 * Penetration Rate % (with shaded 95% Wilson CI band) and Mission-Kill Risk %,
 * highlighting the >= 50% threshold knee and supporting tap/hover point inspection.
 */
export function buildSensitivitySweepChart(
  result: SensitivitySweepResult,
  scope: 'desktop' | 'mobile',
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.id = `${scope}-sweep-chart-wrap`;
  wrap.className = 'space-y-1.5';

  const points = result.points;
  if (points.length === 0) {
    return wrap;
  }

  const width = 320;
  const height = 166;
  const padL = 34;
  const padR = 12;
  const padT = 14;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const xFor = (idx: number): number =>
    points.length <= 1 ? padL + plotW / 2 : padL + (idx / (points.length - 1)) * plotW;
  const yFor = (pct: number): number =>
    padT + plotH * (1 - Math.max(0, Math.min(100, pct)) / 100);

  const svg = svgEl('svg', {
    id: `${scope}-sweep-svg`,
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': `Sensitivity sweep chart by ${result.axisLabel}`,
    class: 'w-full h-auto block select-none rounded-lg bg-[#090d12] border border-slate-700/45',
  });

  // Horizontal grid lines (0%, 25%, 50%, 75%, 100%)
  for (const pct of [0, 25, 50, 75, 100]) {
    const y = yFor(pct);
    svg.append(
      svgEl('line', {
        x1: padL,
        y1: y.toFixed(1),
        x2: width - padR,
        y2: y.toFixed(1),
        stroke: pct === 50 ? 'rgba(245, 158, 11, 0.32)' : 'rgba(148, 163, 184, 0.14)',
        'stroke-width': pct === 50 ? 1 : 0.8,
        'stroke-dasharray': pct === 50 ? '3,3' : '',
      }),
    );
    if (pct === 0 || pct === 50 || pct === 100) {
      const lbl = svgEl('text', {
        x: padL - 5,
        y: (y + 3).toFixed(1),
        'text-anchor': 'end',
        fill: '#94a3b8',
        'font-size': 8.5,
        'font-family': 'JetBrains Mono, ui-monospace, monospace',
      });
      lbl.textContent = `${pct}%`;
      svg.append(lbl);
    }
  }

  // Shaded 95% Wilson CI polygon band for Penetration Rate
  const upperCoords = points.map((p, i) => `${xFor(i).toFixed(1)},${yFor(p.penetrationCi95.upperPct).toFixed(1)}`);
  const lowerCoords = [...points]
    .reverse()
    .map((p, revIdx) => {
      const origIdx = points.length - 1 - revIdx;
      return `${xFor(origIdx).toFixed(1)},${yFor(p.penetrationCi95.lowerPct).toFixed(1)}`;
    });

  svg.append(
    svgEl('polygon', {
      id: `${scope}-sweep-ci-band`,
      points: [...upperCoords, ...lowerCoords].join(' '),
      fill: 'rgba(244, 63, 94, 0.16)',
      stroke: 'none',
    }),
  );

  // Threshold knee vertical marker (>= 50% risk)
  if (result.thresholdKneeIndex !== null && points[result.thresholdKneeIndex]) {
    const kx = xFor(result.thresholdKneeIndex);
    svg.append(
      svgEl('line', {
        x1: kx.toFixed(1),
        y1: padT,
        x2: kx.toFixed(1),
        y2: padT + plotH,
        stroke: 'rgba(34, 211, 238, 0.65)',
        'stroke-width': 1.2,
        'stroke-dasharray': '3,2',
      }),
    );
  }

  // Mission-Kill Risk % polyline (amber dashed)
  const mkLinePts = points
    .map((p, i) => `${xFor(i).toFixed(1)},${yFor(p.missionKillRatePct).toFixed(1)}`)
    .join(' ');
  svg.append(
    svgEl('polyline', {
      points: mkLinePts,
      fill: 'none',
      stroke: '#f59e0b',
      'stroke-width': 1.8,
      'stroke-dasharray': '4,2.5',
      'stroke-linejoin': 'round',
    }),
  );

  // Penetration Rate % polyline (rose solid)
  const penLinePts = points
    .map((p, i) => `${xFor(i).toFixed(1)},${yFor(p.penetrationRatePct).toFixed(1)}`)
    .join(' ');
  svg.append(
    svgEl('polyline', {
      points: penLinePts,
      fill: 'none',
      stroke: '#f43f5e',
      'stroke-width': 2.2,
      'stroke-linejoin': 'round',
    }),
  );

  // X-axis tick labels (spaced to prevent collisions on 8-9 points)
  const stepTick = points.length >= 9 ? 2 : points.length >= 7 ? 2 : 1;
  for (let i = 0; i < points.length; i++) {
    const pt = points[i]!;
    if (i % stepTick === 0 || i === points.length - 1) {
      const tick = svgEl('text', {
        x: xFor(i).toFixed(1),
        y: (padT + plotH + 13).toFixed(1),
        'text-anchor': i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle',
        fill: '#94a3b8',
        'font-size': 8,
        'font-family': 'JetBrains Mono, ui-monospace, monospace',
      });
      tick.textContent = pt.label.replace(' m²', '');
      svg.append(tick);
    }
  }

  // Axis title
  const axisTitle = svgEl('text', {
    x: (padL + plotW / 2).toFixed(1),
    y: (height - 4).toFixed(1),
    'text-anchor': 'middle',
    fill: '#cbd5e1',
    'font-size': 8.5,
    'font-weight': 600,
    'font-family': 'JetBrains Mono, ui-monospace, monospace',
  });
  axisTitle.textContent = result.axisLabel;
  svg.append(axisTitle);

  // Interactive readout bar
  const readout = document.createElement('div');
  readout.id = `${scope}-sweep-readout`;
  readout.className =
    'rounded-lg bg-black/35 border border-slate-700/45 px-2.5 py-1.5 font-mono-tabular text-[10px] leading-snug text-slate-200';
  const defaultIdx = result.thresholdKneeIndex ?? points.length - 1;
  readout.textContent = formatPointReadout(points[defaultIdx]!);

  // Interactive data dots
  const dots: SVGCircleElement[] = [];
  const selectPoint = (idx: number): void => {
    const pt = points[idx];
    if (!pt) return;
    readout.textContent = formatPointReadout(pt);
    dots.forEach((d, dIdx) => {
      d.setAttribute('r', dIdx === idx ? '4.8' : '3.2');
      d.setAttribute('stroke-width', dIdx === idx ? '2' : '1.2');
    });
  };

  for (let i = 0; i < points.length; i++) {
    const pt = points[i]!;
    const cx = xFor(i);
    const cy = yFor(pt.penetrationRatePct);
    const isKnee = i === result.thresholdKneeIndex;

    const dot = svgEl('circle', {
      cx: cx.toFixed(1),
      cy: cy.toFixed(1),
      r: i === defaultIdx ? 4.8 : 3.2,
      fill: isKnee ? '#22d3ee' : '#f43f5e',
      stroke: '#0b0f14',
      'stroke-width': i === defaultIdx ? 2 : 1.2,
      'data-sweep-index': i,
      'data-sweep-value': pt.axisValue,
      class: 'cursor-pointer',
    });
    dots.push(dot);

    // Larger invisible hit circle for easy touchscreen tapping
    const hit = svgEl('circle', {
      cx: cx.toFixed(1),
      cy: cy.toFixed(1),
      r: 12,
      fill: 'transparent',
      class: 'cursor-pointer',
    });
    hit.addEventListener('pointerenter', () => selectPoint(i));
    hit.addEventListener('click', () => selectPoint(i));
    svg.append(dot, hit);
  }

  // Legend + Knee chip row
  const legendRow = document.createElement('div');
  legendRow.className = 'flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-mono-tabular';

  const legendLeft = document.createElement('div');
  legendLeft.className = 'flex items-center gap-2.5 text-slate-400';
  legendLeft.innerHTML =
    '<span class="inline-flex items-center gap-1"><span class="inline-block w-2.5 h-0.5 bg-rose-500"></span>Pen % + 95% CI</span>' +
    '<span class="inline-flex items-center gap-1"><span class="inline-block w-2.5 h-0.5 bg-amber-400"></span>MK Risk %</span>';

  const kneeBadge = document.createElement('span');
  kneeBadge.id = `${scope}-sweep-knee-badge`;
  kneeBadge.className = result.thresholdKneeLabel
    ? 'px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/40 text-cyan-200 font-semibold'
    : 'px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300';
  kneeBadge.textContent = result.thresholdKneeLabel
    ? `≥50% Knee: ${result.thresholdKneeLabel}`
    : 'All pts <50% risk';

  legendRow.append(legendLeft, kneeBadge);
  wrap.append(legendRow, svg, readout);
  return wrap;
}
