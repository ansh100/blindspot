import type { Map as MapLibreMap } from 'maplibre-gl';
import { DEFENDED_TARGET_MAP, THREAT_PRESETS } from '../data';
import {
  destinationPoint,
  normalizeDegrees,
  resolveEffectiveKeepOutKm,
  resolveKeepOutMode,
} from '../physics';
import type { ScenarioState } from '../state/store';
import type { GeoPoint } from '../types';

export const DEFAULT_CARD_WIDTH = 1600;
export const DEFAULT_CARD_HEIGHT = 900;
const TOP_BAR_H = 84;
const BOTTOM_BAR_H = 114;
const SOJ_CARD_STROBE_RANGE_M = 240_000;

export interface TacticalCardSummary {
  readonly title: string;
  readonly regionTag: string;
  readonly targetLine: string;
  readonly sitesLine: string;
  readonly ewTags: readonly string[];
  readonly mythHeadline: string;
  readonly mythSubline: string;
  readonly hasVerdict: boolean;
  readonly verdictLabel: string;
  readonly verdictTone: 'emerald' | 'amber' | 'red' | 'slate';
  readonly verdictSubline: string;
  readonly simHeadline: string | null;
  readonly simSubline: string | null;
}

export interface ExportTacticalCardResult {
  readonly filename: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sharedNatively: boolean;
  readonly file: File;
}

/**
 * Converts a theater/scenario title into a clean PNG export filename.
 */
export function slugifyScenarioFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `blindspot-${slug || 'scenario'}.png`;
}

/**
 * Pure summary builder used by both the 16:9 PNG Tactical Card renderer and unit tests.
 */
export function buildTacticalCardSummary(state: ScenarioState): TacticalCardSummary {
  const title = state.customTitle ?? state.hotspot.name;
  const activeCount = state.radars.filter((r) => r.enabled).length;
  const totalCount = state.radars.length;

  const targetLine =
    `TARGET ${state.target.altitudeMeters.toLocaleString()}m ${state.target.altitudeReference.toUpperCase()} · ${state.target.rcsM2} m² RCS`;
  const sitesLine =
    activeCount === totalCount
      ? `${activeCount} ACTIVE SITE${activeCount === 1 ? '' : 'S'}`
      : `${activeCount}/${totalCount} ACTIVE SITES`;

  const mythHeadline = state.stats
    ? `${state.stats.coverageAreaKm2.toLocaleString()} km² · ${state.stats.coverageVsBrochurePct.toFixed(1)}% of brochure`
    : 'Computing viewshed…';
  const atmNote =
    state.atmosphere === 'maritime_ducting'
      ? 'Maritime Duct k=2.0 (12,742 km)'
      : state.atmosphere === 'monsoon_rain'
        ? 'Monsoon Rain · 4/3-Earth'
        : '4/3-Earth R_eff 8,495 km';
  const mythSubline = state.stats
    ? `vs. ${state.stats.brochureAreaKm2.toLocaleString()} km² flat-Earth brochure · ${atmNote}`
    : `${atmNote} · Terrarium DEM`;

  const ewTags: string[] = [];
  if (state.atmosphere === 'maritime_ducting') ewTags.push('DUCT k=2.0');
  else if (state.atmosphere === 'monsoon_rain') ewTags.push('MONSOON');
  if (state.networkedIaccs) ewTags.push('IACCS');
  if (state.standoffJammer.enabled) ewTags.push(`SOJ ${state.standoffJammer.jamPowerKw}kW`);
  if (state.selfProtectionJamming) ewTags.push('SPJ');
  if ((state.simConfig.seadArmCount ?? 0) > 0) {
    ewTags.push(`${state.simConfig.seadArmCount} SEAD`);
  }
  const activeAxesCount = state.attackAxes.filter((a) => a.waypoints.length >= 2).length;
  if (activeAxesCount > 1) {
    ewTags.push(`${activeAxesCount}-AXIS`);
  }

  const sim = state.simResult;
  const simHeadline = sim
    ? `PEN ${sim.penetrationRatePct.toFixed(0)}% · MK ${sim.missionKillRatePct.toFixed(0)}%`
    : null;
  const simSubline = sim
    ? `${sim.trials}t (${sim.raidSize}w${sim.decoyCount > 0 ? `+${sim.decoyCount}d` : ''}) · CER ${sim.costExchangeRatio !== null ? `${sim.costExchangeRatio.toFixed(2)}:1` : '—'}${(sim.radarsSuppressedMean ?? 0) > 0 ? ` · ${(sim.radarsSuppressedMean ?? 0).toFixed(1)} sup` : ''}`
    : null;

  const analysis = state.pathAnalysis;
  if (!analysis || analysis.samples.length < 2) {
    return {
      title,
      regionTag: state.hotspot.regionTag,
      targetLine,
      sitesLine,
      ewTags,
      mythHeadline,
      mythSubline,
      hasVerdict: false,
      verdictLabel: 'NO ATTACK VECTOR',
      verdictTone: 'slate',
      verdictSubline: 'Plot waypoints in Attack tab to evaluate SAM intercept',
      simHeadline,
      simSubline,
    };
  }

  const v = analysis.verdict;
  const verdictTone: TacticalCardSummary['verdictTone'] =
    v.level === 'intercepted' ? 'red' : v.level === 'marginal' ? 'amber' : 'emerald';

  let verdictSubline: string;
  if (v.level === 'intercepted' && v.interceptKm !== null && v.interceptTimeSec !== null) {
    verdictSubline =
      `${v.interceptingRadarLabel ?? 'SAM'} at ${v.interceptKm.toFixed(1)} km · T+${v.interceptTimeSec.toFixed(0)}s · Lock ${v.longestContinuousLockSec.toFixed(1)}s`;
  } else if (v.firstDetectionKm !== null) {
    verdictSubline =
      `1st detect ${v.firstDetectionKm.toFixed(1)} km · Exp ${v.totalExposureSec.toFixed(1)}s · Max lock ${v.longestContinuousLockSec.toFixed(1)}s`;
  } else {
    verdictSubline =
      `Masked across ${analysis.totalDistanceKm.toFixed(0)} km · 0.0s exposure · 0.0s lock`;
  }

  return {
    title,
    regionTag: state.hotspot.regionTag,
    targetLine,
    sitesLine,
    ewTags,
    mythHeadline,
    mythSubline,
    hasVerdict: true,
    verdictLabel: v.label,
    verdictTone,
    verdictSubline,
    simHeadline,
    simSubline,
  };
}

function waitForFreshMapFrame(map: MapLibreMap): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(finish, 250);
    map.once('render', () => {
      clearTimeout(timer);
      finish();
    });
    map.triggerRepaint();
  });
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function projectToCard(
  map: MapLibreMap,
  point: GeoPoint,
  cropOffsetX: number,
  cropOffsetY: number,
  scaleX: number,
  scaleY: number,
): { readonly x: number; readonly y: number } {
  const projected = map.project([point.lng, point.lat]);
  return {
    x: (projected.x - cropOffsetX) * scaleX,
    y: (projected.y - cropOffsetY) * scaleY,
  };
}

function drawOverlayMarkers(
  ctx: CanvasRenderingContext2D,
  map: MapLibreMap,
  state: ScenarioState,
  dstW: number,
  dstH: number,
  cropOffsetX: number,
  cropOffsetY: number,
  scaleX: number,
  scaleY: number,
): void {
  const safeTop = TOP_BAR_H + 14;
  const safeBottom = dstH - BOTTOM_BAR_H - 14;
  const elevMap = state.stats?.siteGroundElevationsM ?? {};

  // Draw active Standoff Jammer (SOJ) 35° strobe wedge & aircraft marker
  if (state.standoffJammer.enabled) {
    const jam = state.standoffJammer;
    const jOrigin = projectToCard(map, jam.position, cropOffsetX, cropOffsetY, scaleX, scaleY);
    const half = Math.max(5, jam.beamWidthDeg / 2);
    const startAz = normalizeDegrees(jam.azimuthDeg - half);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(jOrigin.x, jOrigin.y);
    for (let i = 0; i <= 24; i++) {
      const az = normalizeDegrees(startAz + (i / 24) * jam.beamWidthDeg);
      const tip = destinationPoint(jam.position, az, SOJ_CARD_STROBE_RANGE_M);
      const tp = projectToCard(map, tip, cropOffsetX, cropOffsetY, scaleX, scaleY);
      ctx.lineTo(tp.x, tp.y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(217, 70, 239, 0.16)';
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.setLineDash([7, 5]);
    ctx.strokeStyle = 'rgba(232, 121, 249, 0.72)';
    ctx.stroke();

    if (jOrigin.x >= 16 && jOrigin.x <= dstW - 16 && jOrigin.y >= safeTop && jOrigin.y <= safeBottom) {
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(jOrigin.x, jOrigin.y, 10, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(11, 15, 20, 0.85)';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#e879f9';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(jOrigin.x, jOrigin.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#f0abfc';
      ctx.fill();

      const lbl = `SOJ ${jam.jamPowerKw}kW`;
      ctx.font = '700 11px "JetBrains Mono", ui-monospace, monospace';
      const pw = ctx.measureText(lbl).width + 16;
      const px = Math.max(12, Math.min(dstW - pw - 12, jOrigin.x - pw / 2));
      const py = jOrigin.y - 34;
      if (py >= TOP_BAR_H + 4) {
        roundRectPath(ctx, px, py, pw, 22, 6);
        ctx.fillStyle = 'rgba(11, 15, 20, 0.9)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(232, 121, 249, 0.65)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#f5d0fe';
        ctx.fillText(lbl, px + pw / 2, py + 11);
      }
    }
    ctx.restore();
  }

  // Draw active Defended Target diamond & Keep-Out ring
  const defTarget = state.defendedTargetId
    ? (DEFENDED_TARGET_MAP[state.defendedTargetId] ?? null)
    : null;
  if (defTarget) {
    const threat = THREAT_PRESETS[state.threatId];
    const mode = resolveKeepOutMode(state.simConfig.keepOutMode, state.simConfig.enforceKeepOut);
    const keepOutKm = resolveEffectiveKeepOutKm(defTarget, threat, mode);
    const tPt = projectToCard(map, defTarget.position, cropOffsetX, cropOffsetY, scaleX, scaleY);

    ctx.save();
    if (keepOutKm > 0) {
      ctx.beginPath();
      for (let i = 0; i <= 48; i++) {
        const az = (i / 48) * 360;
        const ringGeo = destinationPoint(defTarget.position, az, keepOutKm * 1000);
        const rp = projectToCard(map, ringGeo, cropOffsetX, cropOffsetY, scaleX, scaleY);
        if (i === 0) ctx.moveTo(rp.x, rp.y);
        else ctx.lineTo(rp.x, rp.y);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(245, 158, 11, 0.08)';
      ctx.fill();
      ctx.setLineDash([8, 5]);
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.78)';
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (tPt.x >= 16 && tPt.x <= dstW - 16 && tPt.y >= safeTop && tPt.y <= safeBottom) {
      const r = 10;
      ctx.beginPath();
      ctx.moveTo(tPt.x, tPt.y - r);
      ctx.lineTo(tPt.x + r, tPt.y);
      ctx.lineTo(tPt.x, tPt.y + r);
      ctx.lineTo(tPt.x - r, tPt.y);
      ctx.closePath();
      ctx.fillStyle = 'rgba(245, 158, 11, 0.92)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#0b0f14';
      ctx.stroke();

      const sub =
        mode === 'off'
          ? 'KEEP-OUT OFF'
          : mode === 'threat_aware' && threat.isExpendable
            ? `${keepOutKm} km TERMINAL`
            : `${keepOutKm} km STANDOFF`;
      ctx.font = '700 12px Inter, ui-sans-serif, system-ui, sans-serif';
      const w1 = ctx.measureText(defTarget.name).width;
      ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
      const w2 = ctx.measureText(sub).width;
      const pw = Math.max(w1, w2) + 18;
      const ph = 34;
      const px = Math.max(12, Math.min(dstW - pw - 12, tPt.x - pw / 2));
      const py = tPt.y + 14;
      if (py + ph <= dstH - BOTTOM_BAR_H - 4) {
        roundRectPath(ctx, px, py, pw, ph, 6);
        ctx.fillStyle = 'rgba(11, 15, 20, 0.92)';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.65)';
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#fef3c7';
        ctx.font = '700 12px Inter, ui-sans-serif, system-ui, sans-serif';
        ctx.fillText(defTarget.name, px + pw / 2, py + 4);
        ctx.fillStyle = '#fbbf24';
        ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
        ctx.fillText(sub, px + pw / 2, py + 19);
      }
    }
    ctx.restore();
  }

  // Draw secondary coordinated attack axes (dashed amber/violet/cyan)
  const secondaryPalette = ['#f59e0b', '#a78bfa', '#22d3ee'] as const;
  const secondaryAxes = state.attackAxes.filter(
    (ax) => ax.id !== state.activeAxisId && ax.waypoints.length >= 2,
  );
  if (secondaryAxes.length > 0) {
    ctx.save();
    secondaryAxes.forEach((ax, idx) => {
      const color = secondaryPalette[idx % secondaryPalette.length] ?? '#f59e0b';
      ctx.beginPath();
      ax.waypoints.forEach((wp, wi) => {
        const p = projectToCard(map, wp, cropOffsetX, cropOffsetY, scaleX, scaleY);
        if (wi === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.setLineDash([8, 5]);
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = color;
      ctx.stroke();
    });
    ctx.restore();
  }

  // Draw radar site & C2 node markers since DOM markers are not captured in WebGL buffer.
  for (const radar of state.radars) {
    if (!radar.enabled) continue;
    const pt = projectToCard(map, radar.position, cropOffsetX, cropOffsetY, scaleX, scaleY);
    if (pt.x < 16 || pt.x > dstW - 16 || pt.y < safeTop || pt.y > safeBottom) continue;

    const isAirborne = radar.presetId === 'awacs';
    const isEwr = radar.presetId === 'ewr_vhf';
    const isC2 = radar.presetId === 'iaccs_c2';
    const accent = isC2 ? '#818cf8' : isAirborne ? '#f59e0b' : isEwr ? '#a78bfa' : '#10b981';

    ctx.save();
    if (isC2) {
      // Indigo diamond for IACCS C2 / Relay Node
      const r = 9;
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y - r);
      ctx.lineTo(pt.x + r, pt.y);
      ctx.lineTo(pt.x, pt.y + r);
      ctx.lineTo(pt.x - r, pt.y);
      ctx.closePath();
      ctx.fillStyle = 'rgba(30, 27, 75, 0.9)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = accent;
      ctx.stroke();
    } else {
      // Outer ring
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 11, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(11, 15, 20, 0.75)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = accent;
      ctx.stroke();

      // Inner dot
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.fill();
    }

    // Pill label above site
    const elev = elevMap[radar.id];
    const line1 = radar.label;
    const line2 = isC2
      ? `C2 · ${radar.datalinkRangeKm ?? 280} km`
      : radar.mountReference === 'msl'
        ? `${Math.round(radar.mountHeightMeters).toLocaleString()}m MSL`
        : elev !== undefined
          ? `${Math.round(elev).toLocaleString()}m DEM`
          : '';

    ctx.font = '600 13px Inter, ui-sans-serif, system-ui, sans-serif';
    const w1 = ctx.measureText(line1).width;
    ctx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
    const w2 = line2 ? ctx.measureText(line2).width : 0;
    const pillW = Math.max(w1, w2) + 18;
    const pillH = line2 ? 38 : 24;
    const pillX = Math.max(12, Math.min(dstW - pillW - 12, pt.x - pillW / 2));
    const pillY = pt.y - 16 - pillH;

    if (pillY >= TOP_BAR_H + 4) {
      roundRectPath(ctx, pillX, pillY, pillW, pillH, 6);
      ctx.fillStyle = 'rgba(11, 15, 20, 0.9)';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = isC2
        ? 'rgba(129, 140, 248, 0.65)'
        : isAirborne
          ? 'rgba(245, 158, 11, 0.5)'
          : isEwr
            ? 'rgba(167, 139, 250, 0.55)'
            : 'rgba(16, 185, 129, 0.45)';
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#f1f5f9';
      ctx.font = '600 13px Inter, ui-sans-serif, system-ui, sans-serif';
      ctx.fillText(line1, pillX + pillW / 2, pillY + 5);

      if (line2) {
        ctx.fillStyle = isC2 ? '#a5b4fc' : isAirborne ? '#fcd34d' : isEwr ? '#c4b5fd' : '#34d399';
        ctx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
        ctx.fillText(line2, pillX + pillW / 2, pillY + 21);
      }
    }
    ctx.restore();
  }

  // Draw First Detection & Intercept callout pins if present.
  const verdict = state.pathAnalysis?.verdict;
  if (!verdict) return;

  const pins: {
    readonly pos: GeoPoint;
    readonly title: string;
    readonly sub: string;
    readonly color: string;
    readonly text: string;
  }[] = [];

  if (verdict.firstDetectionPosition && verdict.firstDetectionKm !== null) {
    pins.push({
      pos: verdict.firstDetectionPosition,
      title: '1ST DETECT',
      sub: `${verdict.firstDetectionKm.toFixed(0)} km`,
      color: '#f59e0b',
      text: '#fcd34d',
    });
  }

  if (verdict.interceptPosition && verdict.interceptKm !== null) {
    pins.push({
      pos: verdict.interceptPosition,
      title: 'INTERCEPT',
      sub: `${verdict.interceptKm.toFixed(0)} km`,
      color: '#ef4444',
      text: '#fca5a5',
    });
  }

  for (const pin of pins) {
    const pt = projectToCard(map, pin.pos, cropOffsetX, cropOffsetY, scaleX, scaleY);
    if (pt.x < 16 || pt.x > dstW - 16 || pt.y < safeTop || pt.y > safeBottom) continue;

    ctx.save();
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 9, 0, Math.PI * 2);
    ctx.fillStyle = pin.color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#0b0f14';
    ctx.stroke();

    ctx.font = '700 11px "JetBrains Mono", ui-monospace, monospace';
    const w1 = ctx.measureText(pin.title).width;
    ctx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
    const w2 = ctx.measureText(pin.sub).width;
    const pillW = Math.max(w1, w2) + 16;
    const pillH = 34;
    const pillX = Math.max(12, Math.min(dstW - pillW - 12, pt.x - pillW / 2));
    const pillY = pt.y + 13;

    if (pillY + pillH <= dstH - BOTTOM_BAR_H - 4) {
      roundRectPath(ctx, pillX, pillY, pillW, pillH, 6);
      ctx.fillStyle = 'rgba(11, 15, 20, 0.92)';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = pin.color;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = pin.text;
      ctx.font = '700 11px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillText(pin.title, pillX + pillW / 2, pillY + 4);
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillText(pin.sub, pillX + pillW / 2, pillY + 18);
    }
    ctx.restore();
  }
}

function drawRadarIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, 15, 0, Math.PI * 2);
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 2.4;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 8, 0, Math.PI * 2);
  ctx.strokeStyle = '#10b981';
  ctx.lineWidth = 2.4;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + 11, cy - 11);
  ctx.strokeStyle = '#10b981';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 2.8, 0, Math.PI * 2);
  ctx.fillStyle = '#10b981';
  ctx.fill();
  ctx.restore();
}

/**
 * Composites a sharp 1600x900 (16:9) social-ready tactical card PNG canvas from the live MapLibre map.
 */
export async function composeTacticalCardCanvas(
  map: MapLibreMap,
  state: ScenarioState,
  options?: { readonly width?: number; readonly height?: number },
): Promise<HTMLCanvasElement> {
  const dstW = options?.width ?? DEFAULT_CARD_WIDTH;
  const dstH = options?.height ?? DEFAULT_CARD_HEIGHT;

  await waitForFreshMapFrame(map);

  const glCanvas = map.getCanvas();
  const glW = glCanvas.width;
  const glH = glCanvas.height;
  const cssRect = glCanvas.getBoundingClientRect();
  const cssW = Math.max(1, cssRect.width || glW);
  const cssH = Math.max(1, cssRect.height || glH);

  const card = document.createElement('canvas');
  card.width = dstW;
  card.height = dstH;
  const ctx = card.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D export canvas context');
  }

  ctx.fillStyle = '#0b0f14';
  ctx.fillRect(0, 0, dstW, dstH);

  // Cover-crop the WebGL canvas into 16:9 preserving aspect ratio.
  const srcAspect = glW / Math.max(1, glH);
  const dstAspect = dstW / dstH;
  let sx = 0;
  let sy = 0;
  let sw = glW;
  let sh = glH;

  if (srcAspect > dstAspect) {
    sw = glH * dstAspect;
    sx = (glW - sw) / 2;
  } else {
    sh = glW / dstAspect;
    sy = (glH - sh) / 2;
  }

  ctx.drawImage(glCanvas, sx, sy, sw, sh, 0, 0, dstW, dstH);

  // Project DOM markers onto the same cover-cropped card coordinate space.
  const dprX = glW / cssW;
  const dprY = glH / cssH;
  const cropOffsetCssX = sx / dprX;
  const cropOffsetCssY = sy / dprY;
  const scaleX = dstW / (sw / dprX);
  const scaleY = dstH / (sh / dprY);

  drawOverlayMarkers(
    ctx,
    map,
    state,
    dstW,
    dstH,
    cropOffsetCssX,
    cropOffsetCssY,
    scaleX,
    scaleY,
  );

  const summary = buildTacticalCardSummary(state);

  // Subtle top vignette + dark tactical header bar
  const topGrad = ctx.createLinearGradient(0, 0, 0, TOP_BAR_H + 18);
  topGrad.addColorStop(0, 'rgba(7, 11, 16, 0.94)');
  topGrad.addColorStop(0.82, 'rgba(11, 15, 20, 0.88)');
  topGrad.addColorStop(1, 'rgba(11, 15, 20, 0)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, dstW, TOP_BAR_H + 18);

  ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
  ctx.fillRect(0, TOP_BAR_H - 1, dstW, 1);

  drawRadarIcon(ctx, 44, TOP_BAR_H / 2);

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 22px Inter, ui-sans-serif, system-ui, sans-serif';
  ctx.fillText('BLINDSPOT', 72, TOP_BAR_H / 2);

  ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.fillRect(236, 22, 1.5, TOP_BAR_H - 44);

  // Scenario title + region tag
  ctx.fillStyle = '#f1f5f9';
  ctx.font = '600 22px Inter, ui-sans-serif, system-ui, sans-serif';
  ctx.fillText(summary.title, 258, 34);

  ctx.fillStyle = '#22d3ee';
  ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(summary.regionTag.toUpperCase(), 258, 59);

  // Right-side top pills: Active Sites + Target Specs
  const drawRightPill = (rightX: number, label: string, accentBorder: string, color: string): number => {
    ctx.font = '600 14px "JetBrains Mono", ui-monospace, monospace';
    const w = ctx.measureText(label).width + 28;
    const x = rightX - w;
    roundRectPath(ctx, x, 22, w, 40, 10);
    ctx.fillStyle = 'rgba(15, 23, 34, 0.88)';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = accentBorder;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(label, x + w / 2, 42);
    return x - 12;
  };

  let cursorX = dstW - 28;
  cursorX = drawRightPill(cursorX, summary.sitesLine, 'rgba(16, 185, 129, 0.45)', '#6ee7b7');
  cursorX = drawRightPill(cursorX, summary.targetLine, 'rgba(148, 163, 184, 0.32)', '#e2e8f0');
  if (summary.ewTags.length > 0) {
    drawRightPill(
      cursorX,
      summary.ewTags.join(' · '),
      'rgba(217, 70, 239, 0.48)',
      '#f0abfc',
    );
  }

  // Bottom dark tactical bar
  const botY = dstH - BOTTOM_BAR_H;
  const botGrad = ctx.createLinearGradient(0, botY - 18, 0, dstH);
  botGrad.addColorStop(0, 'rgba(11, 15, 20, 0)');
  botGrad.addColorStop(0.18, 'rgba(11, 15, 20, 0.90)');
  botGrad.addColorStop(1, 'rgba(7, 11, 16, 0.96)');
  ctx.fillStyle = botGrad;
  ctx.fillRect(0, botY - 18, dstW, BOTTOM_BAR_H + 18);

  ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
  ctx.fillRect(0, botY, dstW, 1);

  // Left: Myth vs. Reality headline metric
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText('MYTH VS. REALITY (TERRAIN-MASKED COVERAGE)', 32, botY + 18);

  ctx.fillStyle = '#34d399';
  ctx.font = '700 32px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(summary.mythHeadline, 32, botY + 39);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '500 13px Inter, ui-sans-serif, system-ui, sans-serif';
  ctx.fillText(summary.mythSubline, 32, botY + 80);

  // Center separator
  ctx.fillStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.fillRect(620, botY + 20, 1, BOTTOM_BAR_H - 40);

  // Center: Attack Verdict badge & telemetry
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText('ATTACK VECTOR VERDICT', 648, botY + 18);

  const badgeColors =
    summary.verdictTone === 'red'
      ? { bg: 'rgba(239, 68, 68, 0.18)', border: 'rgba(239, 68, 68, 0.65)', text: '#fca5a5' }
      : summary.verdictTone === 'amber'
        ? { bg: 'rgba(245, 158, 11, 0.18)', border: 'rgba(245, 158, 11, 0.65)', text: '#fcd34d' }
        : summary.verdictTone === 'emerald'
          ? { bg: 'rgba(16, 185, 129, 0.18)', border: 'rgba(16, 185, 129, 0.65)', text: '#6ee7b7' }
          : { bg: 'rgba(71, 85, 105, 0.25)', border: 'rgba(148, 163, 184, 0.35)', text: '#cbd5e1' };

  ctx.font = '700 18px "JetBrains Mono", ui-monospace, monospace';
  const badgeW = Math.min(460, ctx.measureText(summary.verdictLabel).width + 28);
  roundRectPath(ctx, 648, botY + 41, badgeW, 33, 8);
  ctx.fillStyle = badgeColors.bg;
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = badgeColors.border;
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.fillStyle = badgeColors.text;
  ctx.fillText(summary.verdictLabel, 662, botY + 58);

  ctx.textBaseline = 'top';
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '500 13px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(summary.verdictSubline, 648, botY + 82);

  // Right: Monte Carlo KPIs (if present) or Color Legend + watermark
  const rightEdge = dstW - 32;
  if (summary.simHeadline && summary.simSubline) {
    ctx.fillStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.fillRect(1130, botY + 20, 1, BOTTOM_BAR_H - 40);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText('MONTE CARLO OPS RESEARCH', 1152, botY + 18);

    ctx.fillStyle = '#fbbf24';
    ctx.font = '700 22px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(summary.simHeadline, 1152, botY + 41);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '500 12px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(summary.simSubline, 1152, botY + 72);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#64748b';
    ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText('ansh100.github.io/blindspot', rightEdge, botY + 92);
  } else {
    const legendItems: readonly { readonly label: string; readonly color: string; readonly dashed?: boolean }[] = [
      { label: '1×', color: '#10b981' },
      { label: '2×', color: '#22d3ee' },
      { label: '3+', color: '#f59e0b' },
      { label: 'Brochure', color: '#ef4444', dashed: true },
    ];

    let lx = rightEdge;
    ctx.textBaseline = 'middle';
    ctx.font = '600 13px "JetBrains Mono", ui-monospace, monospace';
    for (let i = legendItems.length - 1; i >= 0; i--) {
      const item = legendItems[i];
      if (!item) continue;
      const textW = ctx.measureText(item.label).width;
      lx -= textW;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(item.label, lx, botY + 38);

      const swatchW = item.dashed ? 22 : 13;
      const sxPos = lx - swatchW - 7;
      if (item.dashed) {
        ctx.save();
        ctx.beginPath();
        ctx.setLineDash([5, 4]);
        ctx.moveTo(sxPos, botY + 38);
        ctx.lineTo(sxPos + swatchW, botY + 38);
        ctx.strokeStyle = item.color;
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.restore();
      } else {
        roundRectPath(ctx, sxPos, botY + 32, swatchW, 13, 3);
        ctx.fillStyle = item.color;
        ctx.fill();
      }
      lx = sxPos - 18;
    }

    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 14px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText('ansh100.github.io/blindspot', rightEdge, botY + 72);
  }

  // Outer hairline border
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, dstW - 2, dstH - 2);

  return card;
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('Failed to encode PNG blob'));
      }
    }, 'image/png');
  });
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}

/**
 * Generates and downloads (or shares via iOS Share Sheet on coarse touch devices)
 * a 1600x900 PNG Tactical Card for the active scenario.
 */
export async function exportTacticalCard(
  map: MapLibreMap,
  state: ScenarioState,
): Promise<ExportTacticalCardResult> {
  const title = state.customTitle ?? state.hotspot.name;
  const filename = slugifyScenarioFilename(title);
  const canvas = await composeTacticalCardCanvas(map, state, {
    width: DEFAULT_CARD_WIDTH,
    height: DEFAULT_CARD_HEIGHT,
  });
  const blob = await canvasToPngBlob(canvas);
  const file = new File([blob], filename, { type: 'image/png' });

  document.body.dataset['lastCardExport'] = `${canvas.width}x${canvas.height}:${blob.size}:${filename}`;

  const isCoarseTouch =
    typeof window !== 'undefined' &&
    window.matchMedia('(pointer: coarse)').matches;

  let sharedNatively = false;
  if (
    isCoarseTouch &&
    typeof navigator !== 'undefined' &&
    typeof navigator.canShare === 'function' &&
    typeof navigator.share === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({
        files: [file],
        title: `BlindSpot — ${title}`,
      });
      sharedNatively = true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        sharedNatively = true;
      } else {
        triggerDownload(blob, filename);
      }
    }
  } else {
    triggerDownload(blob, filename);
  }

  return {
    filename,
    width: canvas.width,
    height: canvas.height,
    bytes: blob.size,
    sharedNatively,
    file,
  };
}
