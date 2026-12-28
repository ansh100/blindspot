import { DEFENDED_TARGET_MAP, RADAR_PRESETS, THREAT_PRESETS } from '../data';
import {
  computeAbComparisonDelta,
  destinationPoint,
  evaluateIaccsConnectivity,
  generateBrochureEnvelope,
  isC2Node,
  normalizeDegrees,
  resolveEffectiveKeepOutKm,
  resolveKeepOutMode,
} from '../physics';
import type { ScenarioState } from '../state/store';
import type { GeoPoint } from '../types';

const SOJ_STROBE_RANGE_M = 240_000;

export type GeoJsonCoordinate = readonly [number, number] | readonly [number, number, number];

export interface GeoJsonFeature {
  readonly type: 'Feature';
  readonly properties: Readonly<Record<string, string | number | boolean | null>>;
  readonly geometry:
    | { readonly type: 'Point'; readonly coordinates: GeoJsonCoordinate }
    | { readonly type: 'LineString'; readonly coordinates: readonly GeoJsonCoordinate[] }
    | { readonly type: 'Polygon'; readonly coordinates: readonly (readonly GeoJsonCoordinate[])[] };
}

export interface GeoJsonFeatureCollection {
  readonly type: 'FeatureCollection';
  readonly properties: Readonly<Record<string, string | number | boolean | null>>;
  readonly features: readonly GeoJsonFeature[];
}

/**
 * RFC 4180 CSV field escaper.
 */
export function escapeCsvField(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function csvRow(fields: readonly (string | number | boolean | null | undefined)[]): string {
  return fields.map(escapeCsvField).join(',');
}

/**
 * Ensures a GeoJSON Polygon linear ring is explicitly closed (first === last) per RFC 7946.
 */
export function closeLinearRing(
  coords: readonly (readonly [number, number])[],
): readonly (readonly [number, number])[] {
  if (coords.length === 0) {
    return [];
  }
  const first = coords[0]!;
  const last = coords[coords.length - 1]!;
  if (first[0] === last[0] && first[1] === last[1]) {
    return coords;
  }
  return [...coords, [first[0], first[1]]];
}

function buildGeodesicCircleRing(
  center: GeoPoint,
  radiusKm: number,
  segments = 48,
): readonly (readonly [number, number])[] {
  const ring: [number, number][] = [];
  const radiusM = Math.max(100, radiusKm * 1000);
  for (let i = 0; i < segments; i++) {
    const az = (i / segments) * 360;
    const pt = destinationPoint(center, az, radiusM);
    ring.push([Number(pt.lng.toFixed(6)), Number(pt.lat.toFixed(6))]);
  }
  return closeLinearRing(ring);
}

/**
 * Builds tidy per-trial CSV (`blindspot-trials.csv`) from an active Monte Carlo simulation,
 * ready for direct import into R, Python (`pandas`), or Excel.
 */
export function buildTrialsCsv(state: ScenarioState): string {
  const scenarioTitle = state.customTitle ?? state.hotspot.name;
  const defTarget = state.defendedTargetId
    ? (DEFENDED_TARGET_MAP[state.defendedTargetId] ?? null)
    : null;
  const threat = THREAT_PRESETS[state.threatId];
  const keepOutMode = resolveKeepOutMode(state.simConfig.keepOutMode, state.simConfig.enforceKeepOut);
  const keepOutKm = resolveEffectiveKeepOutKm(defTarget, threat, keepOutMode);
  const sim = state.simResult;

  const header = csvRow([
    'scenario',
    'hotspot',
    'defended_target',
    'threat',
    'atmosphere',
    'iaccs',
    'soj_enabled',
    'spj_enabled',
    'sead_arms',
    'keepout_km',
    'raid_size',
    'decoys',
    'doctrine',
    'seed',
    'trial',
    'leakers',
    'mission_killed',
    'interceptors_fired',
    'radars_suppressed',
  ]);

  if (!sim) {
    return `${header}\n`;
  }

  const meta = [
    scenarioTitle,
    state.hotspot.id,
    defTarget?.name ?? 'None',
    threat.name,
    state.atmosphere,
    state.networkedIaccs,
    state.standoffJammer.enabled,
    state.selfProtectionJamming,
    state.simConfig.seadArmCount ?? 0,
    keepOutKm,
    sim.raidSize,
    sim.decoyCount,
    state.simConfig.doctrine,
    sim.seed,
  ];

  const rows: string[] = [header];
  const records = sim.trialRecords ?? [];
  if (records.length > 0) {
    for (const rec of records) {
      rows.push(
        csvRow([
          ...meta,
          rec.trial,
          rec.leakers,
          rec.missionKilled,
          rec.interceptorsFired,
          rec.radarsSuppressed,
        ]),
      );
    }
  } else {
    // Fallback summary row if trialRecords were omitted
    rows.push(
      csvRow([
        ...meta,
        'summary',
        sim.meanLeakersPerTrial,
        sim.missionKillRatePct >= 50,
        sim.meanInterceptorsFired,
        sim.radarsSuppressedMean ?? 0,
      ]),
    );
  }

  return `${rows.join('\n')}\n`;
}

/**
 * Builds tidy parametric Sensitivity Sweep CSV (`blindspot-sweep.csv`) with explicit
 * `Altitude (AGL)` axis labeling when sweeping altitude.
 */
export function buildSweepCsv(state: ScenarioState): string {
  const scenarioTitle = state.customTitle ?? state.hotspot.name;
  const defTarget = state.defendedTargetId
    ? (DEFENDED_TARGET_MAP[state.defendedTargetId] ?? null)
    : null;
  const threat = THREAT_PRESETS[state.threatId];
  const keepOutMode = resolveKeepOutMode(state.simConfig.keepOutMode, state.simConfig.enforceKeepOut);
  const keepOutKm = resolveEffectiveKeepOutKm(defTarget, threat, keepOutMode);
  const sweep = state.sweepResult;

  const header = csvRow([
    'scenario',
    'hotspot',
    'defended_target',
    'threat',
    'atmosphere',
    'iaccs',
    'soj_enabled',
    'spj_enabled',
    'sead_arms',
    'keepout_km',
    'seed',
    'axis',
    'axis_title',
    'axis_value',
    'axis_label',
    'trials_per_point',
    'penetration_pct',
    'pen_ci95_low',
    'pen_ci95_high',
    'mission_kill_pct',
    'mk_ci95_low',
    'mk_ci95_high',
    'mean_leakers',
    'mean_interceptors',
    'radars_suppressed_mean',
    'cost_exchange_ratio',
  ]);

  if (!sweep) {
    return `${header}\n`;
  }

  const rows: string[] = [header];
  for (const pt of sweep.points) {
    rows.push(
      csvRow([
        scenarioTitle,
        state.hotspot.id,
        defTarget?.name ?? 'None',
        threat.name,
        state.atmosphere,
        state.networkedIaccs,
        state.standoffJammer.enabled,
        state.selfProtectionJamming,
        state.simConfig.seadArmCount ?? 0,
        keepOutKm,
        sweep.seed,
        sweep.axis,
        sweep.axisLabel,
        pt.axisValue,
        pt.label,
        sweep.trialsPerPoint,
        pt.penetrationRatePct,
        pt.penetrationCi95.lowerPct,
        pt.penetrationCi95.upperPct,
        pt.missionKillRatePct,
        pt.missionKillCi95.lowerPct,
        pt.missionKillCi95.upperPct,
        pt.meanLeakersPerTrial,
        pt.meanInterceptorsFired,
        pt.radarsSuppressedMean,
        pt.costExchangeRatio ?? '',
      ]),
    );
  }

  return `${rows.join('\n')}\n`;
}

/**
 * Builds a complete, reproducible JSON Operations Research study bundle (`blindspot-report.json`).
 */
export function buildStudyReportJson(state: ScenarioState): string {
  const defTarget = state.defendedTargetId
    ? (DEFENDED_TARGET_MAP[state.defendedTargetId] ?? null)
    : null;
  const threat = THREAT_PRESETS[state.threatId];
  const keepOutMode = resolveKeepOutMode(state.simConfig.keepOutMode, state.simConfig.enforceKeepOut);
  const effectiveKeepOutKm = resolveEffectiveKeepOutKm(defTarget, threat, keepOutMode);

  const abDelta =
    state.abBaseline && state.simResult
      ? computeAbComparisonDelta(state.abBaseline, state.simResult)
      : null;

  const bundle = {
    schemaVersion: 'blindspot-study-v2',
    exportedAtIso: new Date().toISOString(),
    scenario: {
      title: state.customTitle ?? state.hotspot.name,
      hotspotId: state.hotspot.id,
      defendedTarget: defTarget,
      keepOutMode,
      effectiveKeepOutKm,
      targetProfile: state.target,
      threatProfile: threat,
      atmosphere: state.atmosphere,
      networkedIaccs: state.networkedIaccs,
      standoffJammer: state.standoffJammer,
      selfProtectionJamming: state.selfProtectionJamming,
      simConfig: state.simConfig,
      radars: state.radars,
      waypoints: state.waypoints,
      attackAxes: state.attackAxes,
    },
    viewshedStats: state.stats,
    pathAnalysisSummary: state.pathAnalysis
      ? {
          totalDistanceKm: state.pathAnalysis.totalDistanceKm,
          totalDurationSec: state.pathAnalysis.totalDurationSec,
          routeDemZoom: state.pathAnalysis.routeDemZoom ?? null,
          verdict: state.pathAnalysis.verdict,
          interceptorFlightCount: state.pathAnalysis.interceptorFlights.length,
        }
      : null,
    monteCarloResult: state.simResult,
    sensitivitySweep: state.sweepResult,
    abComparison:
      state.abBaseline !== null
        ? {
            baseline: state.abBaseline,
            delta: abDelta,
          }
        : null,
    vulnerabilityRose: state.roseResult,
  };

  return `${JSON.stringify(bundle, null, 2)}\n`;
}

/**
 * Builds a valid RFC 7946 GeoJSON FeatureCollection (`blindspot-layers.geojson`) ready for QGIS.
 * Every Polygon ring is explicitly closed (`first === last`) and every feature carries a consistent
 * `properties.layer` tag for direct styling.
 */
export function buildScenarioGeoJson(state: ScenarioState): GeoJsonFeatureCollection {
  const features: GeoJsonFeature[] = [];
  const defTarget = state.defendedTargetId
    ? (DEFENDED_TARGET_MAP[state.defendedTargetId] ?? null)
    : null;
  const threat = THREAT_PRESETS[state.threatId];
  const keepOutMode = resolveKeepOutMode(state.simConfig.keepOutMode, state.simConfig.enforceKeepOut);
  const effectiveKeepOutKm = resolveEffectiveKeepOutKm(defTarget, threat, keepOutMode);

  // 1. Radar sites + C2 nodes + effective range envelopes
  for (const radar of state.radars) {
    const preset = RADAR_PRESETS[radar.presetId];
    if (isC2Node(radar)) {
      features.push({
        type: 'Feature',
        properties: {
          layer: 'c2_node',
          id: radar.id,
          label: radar.label,
          presetId: radar.presetId,
          enabled: radar.enabled,
          datalinkRangeKm: radar.datalinkRangeKm ?? preset.datalinkRangeKm ?? 280,
        },
        geometry: {
          type: 'Point',
          coordinates: [
            Number(radar.position.lng.toFixed(6)),
            Number(radar.position.lat.toFixed(6)),
          ],
        },
      });
      continue;
    }

    features.push({
      type: 'Feature',
      properties: {
        layer: 'radar_site',
        id: radar.id,
        label: radar.label,
        presetId: radar.presetId,
        category: preset.category,
        radarBand: radar.radarBand,
        enabled: radar.enabled,
        emconMode: radar.emconMode,
        refRangeKm: radar.refRangeKm,
        engagementRangeKm: radar.engagementRangeKm,
        mountHeightMeters: radar.mountHeightMeters,
        mountReference: radar.mountReference,
      },
      geometry: {
        type: 'Point',
        coordinates: [Number(radar.position.lng.toFixed(6)), Number(radar.position.lat.toFixed(6))],
      },
    });

    if (radar.enabled) {
      const env = generateBrochureEnvelope(radar, state.target.rcsM2, 72, {
        target: state.target,
        atmosphere: state.atmosphere,
        threat,
      });
      if (env.ring.length >= 3) {
        const closedRing = closeLinearRing(
          env.ring.map((pt) => [Number(pt.lng.toFixed(6)), Number(pt.lat.toFixed(6))] as const),
        );
        features.push({
          type: 'Feature',
          properties: {
            layer: 'radar_envelope',
            radarId: radar.id,
            label: radar.label,
            radarBand: radar.radarBand,
            effectiveRangeKm: Number(env.effectiveRangeKm.toFixed(1)),
            sectorEnabled: radar.sectorEnabled,
            atmosphere: state.atmosphere,
          },
          geometry: {
            type: 'Polygon',
            coordinates: [closedRing],
          },
        });
      }
    }
  }

  // 1b. Explicit IACCS C2 datalink edges (when networkedIaccs ON)
  if (state.networkedIaccs) {
    const conn = evaluateIaccsConnectivity(state.radars);
    for (const edge of conn.edges) {
      features.push({
        type: 'Feature',
        properties: {
          layer: 'c2_datalink',
          fromId: edge.fromId,
          toId: edge.toId,
          kind: edge.kind,
          distanceKm: edge.distanceKm,
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [Number(edge.from.lng.toFixed(6)), Number(edge.from.lat.toFixed(6))],
            [Number(edge.to.lng.toFixed(6)), Number(edge.to.lat.toFixed(6))],
          ],
        },
      });
    }
  }

  // 2. Defended Target + active Keep-Out ring
  if (defTarget) {
    features.push({
      type: 'Feature',
      properties: {
        layer: 'defended_target',
        id: defTarget.id,
        name: defTarget.name,
        category: defTarget.category,
        hardening: defTarget.hardening,
        keepOutMode,
        effectiveKeepOutKm,
        leakersToNeutralize: defTarget.leakersToNeutralize,
      },
      geometry: {
        type: 'Point',
        coordinates: [
          Number(defTarget.position.lng.toFixed(6)),
          Number(defTarget.position.lat.toFixed(6)),
        ],
      },
    });

    if (effectiveKeepOutKm > 0) {
      features.push({
        type: 'Feature',
        properties: {
          layer: 'keepout_ring',
          targetId: defTarget.id,
          targetName: defTarget.name,
          keepOutMode,
          radiusKm: effectiveKeepOutKm,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [buildGeodesicCircleRing(defTarget.position, effectiveKeepOutKm, 48)],
        },
      });
    }
  }

  // 3. Attack Route LineString (3D [lng, lat, altMsl] when pathAnalysis is available)
  if (state.pathAnalysis && state.pathAnalysis.samples.length >= 2) {
    const routeCoords: GeoJsonCoordinate[] = state.pathAnalysis.samples.map((s) => [
      Number(s.position.lng.toFixed(6)),
      Number(s.position.lat.toFixed(6)),
      Math.round(s.targetAltitudeMsl),
    ]);
    features.push({
      type: 'Feature',
      properties: {
        layer: 'attack_route',
        axisId: state.activeAxisId,
        threatId: state.threatId,
        threatName: threat.name,
        totalDistanceKm: Number(state.pathAnalysis.totalDistanceKm.toFixed(1)),
        verdictLevel: state.pathAnalysis.verdict.level,
        verdictLabel: state.pathAnalysis.verdict.label,
        routeDemZoom: state.pathAnalysis.routeDemZoom ?? null,
      },
      geometry: {
        type: 'LineString',
        coordinates: routeCoords,
      },
    });

    // 4. Deterministic 3D Interceptor Tracks ([lng, lat, altMsl])
    for (const flight of state.pathAnalysis.interceptorFlights) {
      if (flight.track.length < 2) continue;
      const trackCoords: GeoJsonCoordinate[] = flight.track.map((pt) => [
        Number(pt.position.lng.toFixed(6)),
        Number(pt.position.lat.toFixed(6)),
        Math.round(pt.altitudeMsl),
      ]);
      features.push({
        type: 'Feature',
        properties: {
          layer: 'interceptor_track',
          id: flight.id,
          batteryId: flight.batteryId,
          batteryLabel: flight.batteryLabel,
          guidanceType: flight.guidanceType,
          engagedViaDatalink: flight.engagedViaDatalink,
          outcome: flight.outcome,
          launchTimeSec: Number(flight.launchTimeSec.toFixed(1)),
          pitbullTimeSec: flight.pitbullTimeSec !== null ? Number(flight.pitbullTimeSec.toFixed(1)) : null,
          endTimeSec: Number(flight.endTimeSec.toFixed(1)),
          terminalPk: Number(flight.terminalPk.toFixed(3)),
        },
        geometry: {
          type: 'LineString',
          coordinates: trackCoords,
        },
      });
    }
  } else if (state.waypoints.length >= 2) {
    features.push({
      type: 'Feature',
      properties: {
        layer: 'attack_route',
        axisId: 'axis-1',
        threatId: state.threatId,
        threatName: threat.name,
      },
      geometry: {
        type: 'LineString',
        coordinates: state.waypoints.map((wp) => [
          Number(wp.lng.toFixed(6)),
          Number(wp.lat.toFixed(6)),
        ]),
      },
    });
  }

  // 3b. Additional coordinated strike axes (all axes not already exported as the active analyzed axis)
  const exportedPrimaryAxisId = state.pathAnalysis ? state.activeAxisId : 'axis-1';
  for (const ax of state.attackAxes) {
    if (ax.id === exportedPrimaryAxisId || ax.waypoints.length < 2) continue;
    features.push({
      type: 'Feature',
      properties: {
        layer: 'attack_route',
        axisId: ax.id,
        axisLabel: ax.label,
        threatId: state.threatId,
        threatName: threat.name,
      },
      geometry: {
        type: 'LineString',
        coordinates: ax.waypoints.map((wp) => [
          Number(wp.lng.toFixed(6)),
          Number(wp.lat.toFixed(6)),
        ]),
      },
    });
  }

  // 5. Active Standoff Jammer (SOJ) aircraft + strobe wedge
  if (state.standoffJammer.enabled) {
    const jam = state.standoffJammer;
    features.push({
      type: 'Feature',
      properties: {
        layer: 'soj_aircraft',
        altitudeMsl: jam.altitudeMsl,
        jamPowerKw: jam.jamPowerKw,
        azimuthDeg: jam.azimuthDeg,
        beamWidthDeg: jam.beamWidthDeg,
      },
      geometry: {
        type: 'Point',
        coordinates: [
          Number(jam.position.lng.toFixed(6)),
          Number(jam.position.lat.toFixed(6)),
          Math.round(jam.altitudeMsl),
        ],
      },
    });

    const half = Math.max(5, jam.beamWidthDeg / 2);
    const startAz = normalizeDegrees(jam.azimuthDeg - half);
    const steps = 28;
    const rawRing: [number, number][] = [
      [Number(jam.position.lng.toFixed(6)), Number(jam.position.lat.toFixed(6))],
    ];
    for (let i = 0; i <= steps; i++) {
      const az = normalizeDegrees(startAz + (i / steps) * jam.beamWidthDeg);
      const pt = destinationPoint(jam.position, az, SOJ_STROBE_RANGE_M);
      rawRing.push([Number(pt.lng.toFixed(6)), Number(pt.lat.toFixed(6))]);
    }
    features.push({
      type: 'Feature',
      properties: {
        layer: 'soj_strobe',
        jamPowerKw: jam.jamPowerKw,
        azimuthDeg: jam.azimuthDeg,
        beamWidthDeg: jam.beamWidthDeg,
        rangeKm: SOJ_STROBE_RANGE_M / 1000,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [closeLinearRing(rawRing)],
      },
    });
  }

  // 6. 360° Vulnerability Rose Corridors (if scanned)
  if (state.roseResult && defTarget) {
    for (const brg of state.roseResult.bearings) {
      features.push({
        type: 'Feature',
        properties: {
          layer: 'vulnerability_corridor',
          bearingDeg: brg.bearingDeg,
          status: brg.status,
          interceptKm: brg.interceptKm,
          firstDetectionKm: brg.firstDetectionKm,
          interceptingRadarLabel: brg.interceptingRadarLabel,
          engagedViaDatalink: brg.engagedViaDatalink,
          insideKeepOutOnly: brg.insideKeepOutOnly,
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [Number(brg.startPoint.lng.toFixed(6)), Number(brg.startPoint.lat.toFixed(6))],
            [
              Number(defTarget.position.lng.toFixed(6)),
              Number(defTarget.position.lat.toFixed(6)),
            ],
          ],
        },
      });
    }
  }

  return {
    type: 'FeatureCollection',
    properties: {
      generator: 'BlindSpot',
      schemaVersion: 'blindspot-geojson-v2',
      scenario: state.customTitle ?? state.hotspot.name,
      hotspotId: state.hotspot.id,
      atmosphere: state.atmosphere,
      networkedIaccs: state.networkedIaccs,
    },
    features,
  };
}

/**
 * Triggers a client-side Blob file download in the browser.
 */
export function downloadTextBlob(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}
