import { describe, expect, it } from 'vitest';
import {
  buildAttackRouteToTarget,
  DEFENDED_TARGET_MAP,
  findNearestOpposingOrigin,
  HOTSPOT_MAP,
  THREAT_PRESETS,
} from '../../data';
import {
  analyzeAttackPath,
  runMonteCarloSimulation,
  runSensitivitySweep,
  type ElevationSampler,
} from '../../physics';
import {
  createInitialScenarioState,
  pinAbBaselineInState,
  quickDeployDefenseForTarget,
  type ScenarioState,
  selectDefendedTargetInState,
  setAtmosphereInState,
  toggleNetworkedIaccsInState,
  toggleSelfProtectionJammingInState,
  updateSimConfigInState,
  updateStandoffJammerInState,
} from '../../state/store';
import { buildTacticalCardSummary } from '../../ui/cardExporter';
import {
  buildScenarioGeoJson,
  buildStudyReportJson,
  buildSweepCsv,
  buildTrialsCsv,
  closeLinearRing,
  escapeCsvField,
} from '../../utils/dataExporter';

const FLAT_TERRAIN: ElevationSampler = () => 100;

function makePopulatedStudyState(): ScenarioState {
  const chabua = DEFENDED_TARGET_MAP['chabua_afs']!;
  const origin = findNearestOpposingOrigin(chabua);
  const waypoints = buildAttackRouteToTarget(origin, chabua);

  let state = createInitialScenarioState(HOTSPOT_MAP.ladakh);
  state = selectDefendedTargetInState(state, 'chabua_afs');
  state = quickDeployDefenseForTarget(state, chabua, 'indigenous_3_tier');
  state = toggleNetworkedIaccsInState(state);
  state = setAtmosphereInState(state, 'monsoon_rain');
  state = updateStandoffJammerInState(state, { enabled: true, jamPowerKw: 150 });
  state = toggleSelfProtectionJammingInState(state);
  state = updateSimConfigInState(state, { raidSize: 4, seadArmCount: 2, seed: 2026 });

  const threat = THREAT_PRESETS.fighter_4_5;
  const target = {
    altitudeMeters: 4000,
    altitudeReference: 'msl' as const,
    rcsM2: threat.defaultRcsM2,
    rcsPresetId: threat.defaultRcsPresetId,
  };
  state = {
    ...state,
    threatId: 'fighter_4_5',
    target,
    waypoints,
  };

  const pathAnalysis = analyzeAttackPath(
    waypoints,
    state.radars,
    target,
    threat,
    FLAT_TERRAIN,
    {
      networkedIaccs: true,
      defendedTarget: chabua,
      effectiveKeepOutKm: chabua.keepOutRadiusKm,
      atmosphere: state.atmosphere,
      standoffJammer: state.standoffJammer,
      selfProtectionJamming: state.selfProtectionJamming,
    },
  );

  const simResult = runMonteCarloSimulation(
    waypoints,
    state.radars,
    target,
    threat,
    chabua,
    { ...state.simConfig, trials: 100 },
    FLAT_TERRAIN,
    {
      atmosphere: state.atmosphere,
      standoffJammer: state.standoffJammer,
      selfProtectionJamming: state.selfProtectionJamming,
    },
  );

  const sweepResult = runSensitivitySweep(
    waypoints,
    state.radars,
    target,
    threat,
    chabua,
    state.simConfig,
    { axis: 'altitude', trialsPerPoint: 30 },
    FLAT_TERRAIN,
    {
      atmosphere: state.atmosphere,
      standoffJammer: state.standoffJammer,
      selfProtectionJamming: state.selfProtectionJamming,
    },
  );

  state = { ...state, pathAnalysis, simResult, sweepResult };
  state = pinAbBaselineInState(state);
  return state;
}

describe('Research Data Exporters (CSV, JSON, RFC 7946 GeoJSON) & V2 Tactical Card', () => {
  it('escapes RFC 4180 CSV fields and builds tidy per-trial & Altitude (AGL) sweep CSVs', () => {
    expect(escapeCsvField('Chabua, AFS "East"')).toBe('"Chabua, AFS ""East"""');
    expect(escapeCsvField(null)).toBe('');

    const state = makePopulatedStudyState();

    const trialsCsv = buildTrialsCsv(state);
    const trialLines = trialsCsv.trim().split('\n');
    // 1 header + 100 tidy per-trial rows
    expect(trialLines).toHaveLength(101);
    expect(trialLines[0]).toContain('trial,leakers,mission_killed,interceptors_fired,radars_suppressed');

    const sweepCsv = buildSweepCsv(state);
    const sweepLines = sweepCsv.trim().split('\n');
    // 1 header + 9 Altitude (AGL) sweep points
    expect(sweepLines).toHaveLength(10);
    expect(sweepLines[0]).toContain('axis_title');
    expect(sweepLines[1]).toContain('Altitude (AGL)');
    expect(sweepLines[1]).toContain('monsoon_rain');
  });

  it('builds a valid reproducible JSON study bundle including A/B comparison & sweep', () => {
    const state = makePopulatedStudyState();
    const raw = buildStudyReportJson(state);
    const parsed = JSON.parse(raw) as {
      schemaVersion: string;
      scenario: { atmosphere: string; standoffJammer: { enabled: boolean } };
      monteCarloResult: { trials: number };
      sensitivitySweep: { axis: string; points: unknown[] };
      abComparison: { baseline: { seed: number }; delta: { sameSeed: boolean } };
    };

    expect(parsed.schemaVersion).toBe('blindspot-study-v2');
    expect(parsed.scenario.atmosphere).toBe('monsoon_rain');
    expect(parsed.scenario.standoffJammer.enabled).toBe(true);
    expect(parsed.monteCarloResult.trials).toBe(100);
    expect(parsed.sensitivitySweep.axis).toBe('altitude');
    expect(parsed.sensitivitySweep.points).toHaveLength(9);
    expect(parsed.abComparison.baseline.seed).toBe(2026);
    expect(parsed.abComparison.delta.sameSeed).toBe(true);
  });

  it('builds an RFC 7946 GeoJSON FeatureCollection with closed Polygon rings and consistent layer tags', () => {
    const openRing: readonly (readonly [number, number])[] = [
      [95.0, 27.0],
      [95.5, 27.0],
      [95.5, 27.5],
    ];
    const closed = closeLinearRing(openRing);
    expect(closed[0]).toEqual(closed[closed.length - 1]);

    const state = makePopulatedStudyState();
    const fc = buildScenarioGeoJson(state);

    expect(fc.type).toBe('FeatureCollection');
    const layers = new Set(fc.features.map((f) => f.properties.layer));
    expect(layers.has('radar_site')).toBe(true);
    expect(layers.has('radar_envelope')).toBe(true);
    expect(layers.has('defended_target')).toBe(true);
    expect(layers.has('keepout_ring')).toBe(true);
    expect(layers.has('attack_route')).toBe(true);
    expect(layers.has('soj_aircraft')).toBe(true);
    expect(layers.has('soj_strobe')).toBe(true);

    // Every Polygon ring must be explicitly closed per RFC 7946
    for (const f of fc.features) {
      expect(typeof f.properties.layer).toBe('string');
      if (f.geometry.type === 'Polygon') {
        for (const ring of f.geometry.coordinates) {
          expect(ring.length).toBeGreaterThanOrEqual(4);
          expect(ring[0]).toEqual(ring[ring.length - 1]);
        }
      }
    }

    // 3D attack route coordinates carry [lng, lat, altMsl]
    const routeFeature = fc.features.find((f) => f.properties.layer === 'attack_route');
    expect(routeFeature?.geometry.type).toBe('LineString');
    if (routeFeature?.geometry.type === 'LineString') {
      expect(routeFeature.geometry.coordinates[0]?.length).toBe(3);
    }
  });

  it('populates V2 Tactical Card summary with EW/SEAD tags and Monte Carlo KPIs', () => {
    const state = makePopulatedStudyState();
    const summary = buildTacticalCardSummary(state);

    expect(summary.ewTags).toContain('MONSOON');
    expect(summary.ewTags).toContain('IACCS');
    expect(summary.ewTags).toContain('SOJ 150kW');
    expect(summary.ewTags).toContain('SPJ');
    expect(summary.ewTags).toContain('2 SEAD');
    expect(summary.simHeadline).toMatch(/^PEN \d+% · MK \d+%$/);
    expect(summary.simSubline).toContain('100t (4w)');
  });
});
