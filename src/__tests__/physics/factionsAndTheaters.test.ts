import { describe, expect, it } from 'vitest';
import {
  createRadarFromPreset,
  DEFENDED_TARGET_CATALOG,
  DEFENDED_TARGET_MAP,
  DEFENSE_TEMPLATES,
  findNearestOpposingOrigin,
  findOpposingOriginsForTarget,
  getDefenseTemplatesForFaction,
  HOTSPOT_MAP,
  HOTSPOTS,
  RADAR_PRESET_LIST,
  RADAR_PRESETS,
  validateHotspotPreset,
  validateRadarPreset,
} from '../../data';
import {
  ALL_OPERATOR_FACTIONS,
  getAllowedPresetsForFaction,
  isPresetAllowedForFaction,
} from '../../physics';
import {
  addRadarToState,
  createInitialScenarioState,
  getActiveDefenderFaction,
  quickDeployDefenseForTarget,
  selectDefendedTargetInState,
  toggleSandboxUnlockFactionsInState,
  updateRadarInState,
} from '../../state/store';
import type { GuidanceType, RadarPresetId } from '../../types';
import { buildStarterStudies } from '../../utils/scenarioLibrary';
import { decodeCompactScenario, decodeScenarioFromHash, encodeScenarioToHash } from '../../utils/urlState';

const VALID_GUIDANCE: readonly GuidanceType[] = ['active_arh', 'tvm', 'sarh', 'command'];

describe('Milestone 13B: Global Theaters, Reversed Strikes & Faction-Locked IADS', () => {
  it('validates all 35 presets with operator factions, exact GuidanceType enum, and #s= URL round-trip', () => {
    expect(RADAR_PRESET_LIST).toHaveLength(35);

    for (const preset of RADAR_PRESET_LIST) {
      expect(validateRadarPreset(preset)).toBe(true);
      expect(preset.operators.length).toBeGreaterThan(0);
      expect(VALID_GUIDANCE).toContain(preset.guidanceType);
    }

    // Verify all 8 new M13B presets have exact open-source guidance & Pitbull handover properties
    expect(RADAR_PRESETS.hq9be.guidanceType).toBe('active_arh');
    expect(RADAR_PRESETS.hq9be.activeSeekerRangeKm).toBeGreaterThan(0);
    expect(RADAR_PRESETS.sampt_ng.guidanceType).toBe('active_arh');
    expect(RADAR_PRESETS.nasams3.guidanceType).toBe('active_arh');
    expect(['tvm', 'sarh', 'command']).toContain(RADAR_PRESETS.hq9p.guidanceType);
    expect(['tvm', 'sarh', 'command']).toContain(RADAR_PRESETS.ly80.guidanceType);
    expect(['tvm', 'sarh', 'command']).toContain(RADAR_PRESETS.fm90.guidanceType);
    expect(['tvm', 'sarh', 'command']).toContain(RADAR_PRESETS.hq22.guidanceType);
    expect(['tvm', 'sarh', 'command']).toContain(RADAR_PRESETS.hq16b.guidanceType);

    // Round-trip all 8 new presets + sandboxUnlockFactions (`sb: 1`) through #s=...
    const newIds: readonly RadarPresetId[] = [
      'hq9p',
      'hq9be',
      'ly80',
      'fm90',
      'hq22',
      'hq16b',
      'sampt_ng',
      'nasams3',
    ];
    const radars = newIds.map((pid, idx) =>
      createRadarFromPreset(pid, { lat: 32.0 + idx * 0.05, lng: 72.6 + idx * 0.05 }, `r-${pid}`),
    );
    const hash = encodeScenarioToHash({
      hotspotId: 'strike_sargodha',
      customTitle: 'M13B Round-Trip',
      camera: { center: { lat: 32.04, lng: 72.66 }, zoom: 7, pitch: 0, bearing: 0, is3D: false },
      showBrochure: true,
      networkedIaccs: true,
      atmosphere: 'standard',
      sandboxUnlockFactions: true,
      target: { altitudeMeters: 120, altitudeReference: 'agl', rcsM2: 0.1, rcsPresetId: 'cruise_missile' },
      radars,
      threatId: 'supersonic_cruise',
      waypoints: [
        { lat: 31.43, lng: 75.75 },
        { lat: 32.05, lng: 72.66 },
      ],
    });

    const decoded = decodeScenarioFromHash(hash);
    expect(decoded.kind).toBe('ok');
    if (decoded.kind !== 'ok') return;
    expect(decoded.scenario.hotspotId).toBe('strike_sargodha');
    expect(decoded.scenario.sandboxUnlockFactions).toBe(true);
    expect(decoded.scenario.radars.map((r) => r.presetId)).toEqual(newIds);
  });

  it('strictly enforces faction lock on Indian SAMs vs Pakistan/China while permitting universal support assets', () => {
    const indianOnly: readonly RadarPresetId[] = ['kusha_m1', 'kusha_m2', 'kusha_m3', 'barak_8', 'akash_ng', 'qrsam'];
    const universal: readonly RadarPresetId[] = ['ewr_vhf', 'awacs', 'iaccs_c2', 'custom'];

    for (const pid of indianOnly) {
      expect(isPresetAllowedForFaction(pid, 'india', false)).toBe(true);
      expect(isPresetAllowedForFaction(pid, 'pakistan', false)).toBe(false);
      expect(isPresetAllowedForFaction(pid, 'china', false)).toBe(false);
      expect(isPresetAllowedForFaction(pid, 'nato', false)).toBe(false);
      expect(isPresetAllowedForFaction(pid, 'russia', false)).toBe(false);
      // Sandbox unlock lifts all restrictions
      expect(isPresetAllowedForFaction(pid, 'pakistan', true)).toBe(true);
      expect(isPresetAllowedForFaction(pid, 'china', true)).toBe(true);
    }

    for (const faction of ALL_OPERATOR_FACTIONS) {
      for (const pid of universal) {
        expect(isPresetAllowedForFaction(pid, faction, false)).toBe(true);
      }
      expect(getAllowedPresetsForFaction(faction, true)).toHaveLength(35);
    }

    // S-400 is operated by India, China, and Russia (not Pakistan or NATO)
    expect(isPresetAllowedForFaction('s400', 'india', false)).toBe(true);
    expect(isPresetAllowedForFaction('s400', 'china', false)).toBe(true);
    expect(isPresetAllowedForFaction('s400', 'russia', false)).toBe(true);
    expect(isPresetAllowedForFaction('s400', 'pakistan', false)).toBe(false);
    expect(isPresetAllowedForFaction('s400', 'nato', false)).toBe(false);
  });

  it('enforces faction lock across addRadar, updateRadar (re-enable & preset change), cross-faction target switch, and Quick-Deploy', () => {
    // Start in India (Leh AFS) with enabled Indian S-400 + Akash-NG
    let state = createInitialScenarioState(HOTSPOT_MAP.ladakh);
    expect(getActiveDefenderFaction(state)).toBe('india');

    // Switch defended target to PAF Mushaf Sargodha (Pakistan)
    const sargodha = DEFENDED_TARGET_MAP['paf_mushaf_sargodha']!;
    state = selectDefendedTargetInState(state, sargodha.id);
    expect(getActiveDefenderFaction(state)).toBe('pakistan');
    expect(state.defenseTemplate).toBe('pak_3_tier');
    expect(state.optimizerPresetId).toBe('ly80');

    // Previous Indian SAMs (S-400 & Akash-NG) must be auto-disabled on cross-faction switch!
    const oldS400 = state.radars.find((r) => r.presetId === 's400')!;
    const oldAkash = state.radars.find((r) => r.presetId === 'akash_ng')!;
    expect(oldS400.enabled).toBe(false);
    expect(oldAkash.enabled).toBe(false);

    // Re-enabling an out-of-faction disabled radar while locked must be rejected
    const triedReenable = updateRadarInState(state, oldAkash.id, { enabled: true });
    expect(triedReenable.radars.find((r) => r.id === oldAkash.id)?.enabled).toBe(false);

    // Adding an Indian SAM (kusha_m2) on Pakistan while locked must be rejected
    const beforeCount = state.radars.length;
    const triedAddIndian = addRadarToState(state, 'kusha_m2', sargodha.position);
    expect(triedAddIndian.radars.length).toBe(beforeCount);

    // Adding a Pakistani SAM (hq9be) while locked must succeed
    const addedPak = addRadarToState(state, 'hq9be', sargodha.position);
    expect(addedPak.radars.length).toBe(beforeCount + 1);
    const pakSite = addedPak.radars[addedPak.radars.length - 1]!;

    // Changing pakSite's preset to an Indian SAM while locked must be rejected
    const triedSwap = updateRadarInState(addedPak, pakSite.id, { presetId: 'barak_8' });
    expect(triedSwap.radars.find((r) => r.id === pakSite.id)?.presetId).toBe('hq9be');

    // Quick-Deploy with mismatched Indian template must safely fall back to Pakistan's pak_3_tier
    const qdPak = quickDeployDefenseForTarget(state, sargodha, 'indigenous_3_tier');
    expect(qdPak.defenseTemplate).toBe('pak_3_tier');
    const enabledPresets = qdPak.radars.filter((r) => r.enabled).map((r) => r.presetId);
    expect(enabledPresets).toEqual(expect.arrayContaining(['hq9be', 'hq9p', 'ly80', 'fm90']));

    // Unlocking Sandbox Mode permits Indian SAMs and re-enabling old sites
    const unlocked = toggleSandboxUnlockFactionsInState(state, true);
    const addedAfterUnlock = addRadarToState(unlocked, 'kusha_m2', sargodha.position);
    expect(addedAfterUnlock.radars.some((r) => r.presetId === 'kusha_m2')).toBe(true);
    const reenabled = updateRadarInState(unlocked, oldAkash.id, { enabled: true });
    expect(reenabled.radars.find((r) => r.id === oldAkash.id)?.enabled).toBe(true);
  });

  it('deploys accurate faction arsenals for China, NATO, and Russia and validates explicit opposingOriginIds across global theaters', () => {
    const lhasa = DEFENDED_TARGET_MAP['plaaf_lhasa_gonggar']!;
    const kyiv = DEFENDED_TARGET_MAP['kyiv_metro']!;
    const sevastopol = DEFENDED_TARGET_MAP['sevastopol_naval']!;
    const sargodha = DEFENDED_TARGET_MAP['paf_mushaf_sargodha']!;
    const taipei = DEFENDED_TARGET_MAP['taipei_songshan']!;
    const alUdeid = DEFENDED_TARGET_MAP['al_udeid_qatar']!;

    // Explicit opposing launch pairings
    expect(findNearestOpposingOrigin(sargodha).defenderFaction).toBe('india');
    expect(findNearestOpposingOrigin(lhasa).defenderFaction).toBe('india');
    expect(findOpposingOriginsForTarget(taipei).map((o) => o.id)).toEqual(
      expect.arrayContaining(['plaaf_fuzhou', 'plaaf_longtian', 'plaaf_huian']),
    );
    expect(findOpposingOriginsForTarget(kyiv).map((o) => o.id)).toEqual(
      expect.arrayContaining(['ru_bryansk', 'ru_kursk']),
    );
    expect(findOpposingOriginsForTarget(sevastopol).map((o) => o.id)).toEqual(
      expect.arrayContaining(['ua_odesa', 'ua_mykolaiv']),
    );
    expect(findOpposingOriginsForTarget(alUdeid).map((o) => o.id)).toEqual(
      expect.arrayContaining(['ir_bushehr', 'ir_bandar_abbas']),
    );

    // Quick-Deploy per faction
    const chinaQd = quickDeployDefenseForTarget(
      createInitialScenarioState(HOTSPOT_MAP.strike_lhasa),
      lhasa,
      'pla_western_iads',
    );
    expect(chinaQd.radars.filter((r) => r.enabled).map((r) => r.presetId)).toEqual(
      expect.arrayContaining(['s400', 'hq9b', 'hq22', 'hq16b']),
    );

    const natoQd = quickDeployDefenseForTarget(
      createInitialScenarioState(HOTSPOT_MAP.eastern_europe),
      kyiv,
      'nato_layered_shield',
    );
    expect(natoQd.radars.filter((r) => r.enabled).map((r) => r.presetId)).toEqual(
      expect.arrayContaining(['patriot_pac3', 'sampt_ng', 'nasams3']),
    );

    const ruQd = quickDeployDefenseForTarget(
      createInitialScenarioState(HOTSPOT_MAP.black_sea),
      sevastopol,
      'russia_coastal_iads',
    );
    expect(ruQd.radars.filter((r) => r.enabled).map((r) => r.presetId)).toEqual(
      expect.arrayContaining(['s400', 'pantsir_shorad', 'ewr_vhf']),
    );
  });

  it('validates all 11 hotspots, default atmospheres, target catalog entries, templates, and all 5 Starter Studies', () => {
    expect(HOTSPOTS).toHaveLength(11);
    for (const hs of HOTSPOTS) {
      expect(validateHotspotPreset(hs)).toBe(true);
      if (hs.defaultDefendedTargetId) {
        expect(DEFENDED_TARGET_MAP[hs.defaultDefendedTargetId]).toBeDefined();
      }
      // Every enabled default radar in every hotspot must be legal for that hotspot's defenderFaction
      for (const r of hs.radars) {
        if (r.enabled) {
          expect(isPresetAllowedForFaction(r.presetId, hs.defenderFaction, false)).toBe(true);
        }
      }
    }

    // Karwar coast defaults to maritime_ducting atmosphere
    const karwarState = createInitialScenarioState(HOTSPOT_MAP.karwar_coast);
    expect(karwarState.atmosphere).toBe('maritime_ducting');
    expect(karwarState.defendedTargetId).toBe('ins_kadamba_karwar');

    // Every defended target's explicit opposingOriginIds exist in the catalog
    for (const t of DEFENDED_TARGET_CATALOG) {
      for (const oid of t.opposingOriginIds ?? []) {
        expect(DEFENDED_TARGET_MAP[oid]).toBeDefined();
      }
    }

    // Every faction has >= 1 Quick-Deploy template and every site in every template is faction-legal
    for (const faction of ALL_OPERATOR_FACTIONS) {
      const tmpls = getDefenseTemplatesForFaction(faction);
      expect(tmpls.length).toBeGreaterThanOrEqual(1);
      for (const tmpl of tmpls) {
        expect(DEFENSE_TEMPLATES[tmpl.id].faction).toBe(faction);
        for (const site of tmpl.sites) {
          expect(isPresetAllowedForFaction(site.presetId, faction, false)).toBe(true);
        }
      }
    }

    // All 6 Starter Studies decode cleanly
    const starters = buildStarterStudies();
    expect(starters).toHaveLength(6);
    for (const st of starters) {
      const dec = decodeCompactScenario(st.compact);
      expect(dec.kind).toBe('ok');
    }
  });
});
