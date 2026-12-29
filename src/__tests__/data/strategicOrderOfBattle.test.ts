import { describe, expect, it } from 'vitest';
import {
  createRadarFromPreset,
  DEFENDED_TARGET_MAP,
  DEFENSE_TEMPLATES,
  getFullSpectrumDefenseForTarget,
  HOTSPOT_MAP,
  RADAR_PRESETS,
  STRATEGIC_COUNTRY_SUMMARIES,
  STRATEGIC_QUICK_JUMPS,
  STRATEGIC_SITES,
  THREAT_PRESETS,
  validateRadarPreset,
} from '../../data';
import {
  analyzeAttackPath,
  canCuasEngageThreatAtRange,
  computeRadarPolarViewshed,
  CUAS_CRUISE_CIWS_PK,
  CUAS_DRONE_PK,
  destinationPoint,
  isCuasSoftKillBattery,
  isPresetAllowedForFaction,
  resolveCuasTerminalPk,
  runMonteCarloSimulation,
  runMultiPayloadPlayback,
} from '../../physics';
import {
  createInitialScenarioState,
  enterStrategicDrillDownInState,
  setViewModeInState,
} from '../../state/store';
import type { GeoPoint, RadarPresetId, TargetProfile } from '../../types';
import { decodeScenarioFromHash, encodeScenarioToHash } from '../../utils/urlState';

const flatSampler = (): number => 250;

describe('Milestone 15: Full-Spectrum South Asia Strategic IADS Overview & C-UAS Physics', () => {
  it('validates all 6 new operational presets with faction locking and #s= URL round-trip', () => {
    const newIds: readonly RadarPresetId[] = [
      'spyder_mr',
      'samar_shorad',
      'hq16fe',
      'spada_2000',
      'hq17a',
      'cuas_ew_dome',
    ];
    for (const pid of newIds) {
      expect(validateRadarPreset(RADAR_PRESETS[pid])).toBe(true);
    }

    expect(isPresetAllowedForFaction('spyder_mr', 'india', false)).toBe(true);
    expect(isPresetAllowedForFaction('spyder_mr', 'pakistan', false)).toBe(false);
    expect(isPresetAllowedForFaction('samar_shorad', 'india', false)).toBe(true);
    expect(isPresetAllowedForFaction('hq16fe', 'pakistan', false)).toBe(true);
    expect(isPresetAllowedForFaction('hq16fe', 'india', false)).toBe(false);
    expect(isPresetAllowedForFaction('spada_2000', 'pakistan', false)).toBe(true);
    expect(isPresetAllowedForFaction('hq17a', 'china', false)).toBe(true);
    expect(isPresetAllowedForFaction('hq17a', 'pakistan', false)).toBe(true);
    expect(isPresetAllowedForFaction('hq17a', 'india', false)).toBe(false);
    expect(isPresetAllowedForFaction('cuas_ew_dome', 'india', false)).toBe(true);
    expect(isPresetAllowedForFaction('cuas_ew_dome', 'pakistan', false)).toBe(true);
    expect(isPresetAllowedForFaction('cuas_ew_dome', 'china', false)).toBe(true);
    expect(isCuasSoftKillBattery(createRadarFromPreset('cuas_ew_dome', { lat: 30, lng: 75 }, 'cuas-chk'))).toBe(true);

    const radars = newIds.map((pid, idx) =>
      createRadarFromPreset(pid, { lat: 30.0 + idx * 0.05, lng: 75.0 + idx * 0.05 }, `r-${pid}`),
    );
    const hash = encodeScenarioToHash({
      hotspotId: 'western_sector',
      customTitle: 'M15 Presets Round-Trip',
      camera: { center: { lat: 30.2, lng: 75.2 }, zoom: 7, pitch: 0, bearing: 0, is3D: false },
      showBrochure: true,
      networkedIaccs: true,
      atmosphere: 'standard',
      sandboxUnlockFactions: true,
      target: { altitudeMeters: 120, altitudeReference: 'agl', rcsM2: 0.05, rcsPresetId: 'owa_drone' },
      radars,
      threatId: 'owa_drone',
      waypoints: [
        { lat: 30.6, lng: 74.2 },
        { lat: 30.2, lng: 75.2 },
      ],
    });
    const decoded = decodeScenarioFromHash(hash);
    expect(decoded.kind).toBe('ok');
    if (decoded.kind === 'ok') {
      expect(decoded.scenario.radars.map((r) => r.presetId)).toEqual(newIds);
    }
  });

  it('validates all 40 fielded 2026 South Asia STRATEGIC_SITES with zero developmental Kusha presets', () => {
    expect(STRATEGIC_SITES.length).toBe(40);
    const ids = new Set<string>();
    const forbiddenDevPresets = new Set<RadarPresetId>(['kusha_m1', 'kusha_m2', 'kusha_m3']);

    for (const site of STRATEGIC_SITES) {
      expect(ids.has(site.id)).toBe(false);
      ids.add(site.id);

      // Zero developmental Kusha presets on 2026 fielded default map
      expect(forbiddenDevPresets.has(site.presetId)).toBe(false);

      // Strict faction legality, valid catalog target & hotspot IDs, South Asia bounding box
      expect(isPresetAllowedForFaction(site.presetId, site.faction, false)).toBe(true);
      expect(site.linkedTargetId in DEFENDED_TARGET_MAP).toBe(true);
      expect(site.linkedHotspotId in HOTSPOT_MAP).toBe(true);
      expect(site.position.lat).toBeGreaterThanOrEqual(10);
      expect(site.position.lat).toBeLessThanOrEqual(43);
      expect(site.position.lng).toBeGreaterThanOrEqual(64);
      expect(site.position.lng).toBeLessThanOrEqual(100);
      expect(site.envelopeRangeKm).toBeGreaterThan(0);
      expect(site.hubSystemsSummary.length).toBeGreaterThanOrEqual(2);
    }

    // Verify 2026 OSINT precision notes on Delhi BMD & Pakistan C2
    const delhiBmd = STRATEGIC_SITES.find((s) => s.id === 'ind-bmd-delhi');
    expect(delhiBmd?.estimatedInventoryNote).toContain('Phase-I');
    expect(delhiBmd?.estimatedInventoryNote).toContain('Phase-II');
    const pakC2 = STRATEGIC_SITES.find((s) => s.id === 'pak-c2-adges');
    expect(pakC2?.estimatedInventoryNote).toContain('service-level');

    // Verify country summaries & quick jumps
    expect(STRATEGIC_COUNTRY_SUMMARIES).toHaveLength(3);
    for (const qj of STRATEGIC_QUICK_JUMPS) {
      expect(qj.targetId in DEFENDED_TARGET_MAP).toBe(true);
      expect(qj.hotspotId in HOTSPOT_MAP).toBe(true);
    }
  });

  it('enforces Counter-UAS / EW Soft-Kill physics and WTA magazine conservation for S-400 vs OWA Drone', () => {
    const ambala = DEFENDED_TARGET_MAP['ambala_afs']!;
    const cuas = createRadarFromPreset('cuas_ew_dome', ambala.position, 'cuas-1');
    const s400 = createRadarFromPreset('s400', destinationPoint(ambala.position, 25, 14_000), 's400-1');

    // Direct C-UAS engagement gating & Pk rules
    expect(canCuasEngageThreatAtRange(cuas, THREAT_PRESETS.owa_drone, 400, 10_000)).toBe(true);
    expect(canCuasEngageThreatAtRange(cuas, THREAT_PRESETS.owa_drone, 5_000, 5_000)).toBe(false);
    expect(canCuasEngageThreatAtRange(cuas, THREAT_PRESETS.cruise_missile, 400, 3_500)).toBe(true);
    expect(canCuasEngageThreatAtRange(cuas, THREAT_PRESETS.cruise_missile, 400, 9_000)).toBe(false);
    expect(canCuasEngageThreatAtRange(cuas, THREAT_PRESETS.supersonic_cruise, 400, 3_000)).toBe(false);
    expect(canCuasEngageThreatAtRange(cuas, THREAT_PRESETS.stealth_jet, 1_500, 5_000)).toBe(false);
    expect(canCuasEngageThreatAtRange(cuas, THREAT_PRESETS.mrbm_ballistic, 2_000, 3_000)).toBe(false);

    expect(resolveCuasTerminalPk(cuas, THREAT_PRESETS.owa_drone)).toBe(CUAS_DRONE_PK);
    expect(resolveCuasTerminalPk(cuas, THREAT_PRESETS.cruise_missile)).toBe(CUAS_CRUISE_CIWS_PK);
    expect(resolveCuasTerminalPk(cuas, THREAT_PRESETS.stealth_jet)).toBe(0);

    // Viewshed: C-UAS paints dome for owa_drone, empty for stealth_jet
    const droneTarget: TargetProfile = {
      altitudeMeters: 120,
      altitudeReference: 'agl',
      rcsM2: 0.05,
      rcsPresetId: 'owa_drone',
    };
    const dronePolar = computeRadarPolarViewshed(cuas, droneTarget, flatSampler, {
      numRays: 36,
      numSteps: 30,
      threat: THREAT_PRESETS.owa_drone,
    });
    expect(dronePolar!.visibility.reduce((s, v) => s + v, 0)).toBeGreaterThan(100);

    const stealthPolar = computeRadarPolarViewshed(cuas, droneTarget, flatSampler, {
      numRays: 36,
      numSteps: 30,
      threat: THREAT_PRESETS.stealth_jet,
    });
    expect(stealthPolar!.visibility.reduce((s, v) => s + v, 0)).toBe(0);

    // WTA Magazine Conservation: S-400 holds fire on OWA drone corridor covered by co-located C-UAS dome!
    const droneRoute: readonly GeoPoint[] = [
      destinationPoint(ambala.position, 280, 35_000),
      ambala.position,
    ];
    const det = analyzeAttackPath(
      droneRoute,
      [s400, cuas],
      droneTarget,
      THREAT_PRESETS.owa_drone,
      flatSampler,
      { sampleCount: 160, defendedTarget: ambala, effectiveKeepOutKm: 2.5 },
    );
    expect(det).not.toBeNull();
    expect(det!.verdict.level).toBe('intercepted');
    expect(det!.verdict.interceptingRadarId).toBe('cuas-1');
    // Zero S-400 missiles wasted on the drone!
    expect(det!.interceptorFlights.every((f) => f.batteryId === 'cuas-1')).toBe(true);

    // Multi-payload salvo: 6 OWA drones neutralized by C-UAS while S-400 preserves 100% of its magazine
    const salvo = runMultiPayloadPlayback(
      droneRoute,
      [s400, cuas],
      droneTarget,
      THREAT_PRESETS.owa_drone,
      { payloadCount: 6, decoyCount: 0, spacingMode: 'tight_3s' },
      flatSampler,
      { defendedTarget: ambala, effectiveKeepOutKm: 2.5, doctrine: 'shoot_shoot_look', seed: 555 },
    );
    expect(salvo).not.toBeNull();
    expect(salvo!.interceptedRealCount).toBeGreaterThanOrEqual(4);
    expect(salvo!.interceptorFlights.every((f) => f.batteryId === 'cuas-1')).toBe(true);

    // Monte Carlo: S-400 fires 0 rounds while C-UAS neutralizes OWA drone raid
    const mc = runMonteCarloSimulation(
      droneRoute,
      [s400, cuas],
      droneTarget,
      THREAT_PRESETS.owa_drone,
      ambala,
      {
        trials: 100,
        raidSize: 4,
        decoyCount: 0,
        arrivalMode: 'simultaneous_salvo',
        staggerIntervalSec: 8,
        doctrine: 'shoot_shoot_look',
        enforceKeepOut: true,
        keepOutMode: 'threat_aware',
        networkedIaccs: false,
        seed: 2026,
      },
      flatSampler,
    );
    expect(mc).not.toBeNull();
    const s400Summary = mc!.killsByBattery.find((b) => b.radarId === 's400-1');
    const cuasSummary = mc!.killsByBattery.find((b) => b.radarId === 'cuas-1');
    expect(s400Summary?.meanInterceptorsFired ?? 0).toBe(0);
    expect(cuasSummary?.meanInterceptorsFired ?? 0).toBeGreaterThan(0);
  });

  it('builds <= 8-site faction-legal Full-Spectrum defense packages and handles viewMode transitions cleanly', () => {
    for (const targetId of ['hq_wac_delhi', 'chabua_afs', 'paf_mushaf_sargodha', 'plaaf_hotan'] as const) {
      const target = DEFENDED_TARGET_MAP[targetId]!;
      const pkg = getFullSpectrumDefenseForTarget(targetId);
      expect(pkg.length).toBeGreaterThanOrEqual(5);
      expect(pkg.length).toBeLessThanOrEqual(8);
      expect(pkg.some((r) => r.presetId === 'cuas_ew_dome')).toBe(true);
      expect(pkg.some((r) => r.presetId === 'iaccs_c2')).toBe(true);
      for (const site of pkg) {
        expect(isPresetAllowedForFaction(site.presetId, target.defenderFaction, false)).toBe(true);
      }
    }

    // All 5 new Full-Spectrum Quick-Deploy templates obey strict faction lock
    for (const tid of [
      'india_full_spectrum',
      'pak_full_spectrum',
      'pla_full_spectrum',
      'nato_full_spectrum',
      'russia_full_spectrum',
    ] as const) {
      const tmpl = DEFENSE_TEMPLATES[tid];
      for (const s of tmpl.sites) {
        expect(isPresetAllowedForFaction(s.presetId, tmpl.faction, false)).toBe(true);
      }
    }

    // Pure viewMode transitions & atomic drill-down
    const overview = createInitialScenarioState(HOTSPOT_MAP.ladakh, 'strategic_overview');
    expect(overview.viewMode).toBe('strategic_overview');
    expect(overview.statusText).toBe('THEATER OVERVIEW');

    const strikeSargodha = enterStrategicDrillDownInState(
      overview,
      'paf_mushaf_sargodha',
      'strike_sargodha',
      'strike',
    );
    expect(strikeSargodha.viewMode).toBe('tactical');
    expect(strikeSargodha.defendedTargetId).toBe('paf_mushaf_sargodha');
    expect(strikeSargodha.radars.length).toBeLessThanOrEqual(8);
    expect(strikeSargodha.radars.some((r) => r.presetId === 'cuas_ew_dome')).toBe(true);
    expect(strikeSargodha.radars.some((r) => r.presetId === 'hq16fe')).toBe(true);
    expect(strikeSargodha.waypoints.length).toBeGreaterThanOrEqual(2);

    const backToOverview = setViewModeInState(strikeSargodha, 'strategic_overview');
    expect(backToOverview.viewMode).toBe('strategic_overview');
  });
});
