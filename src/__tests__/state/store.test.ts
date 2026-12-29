import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HOTSPOT,
  S400_40V6M_MOUNT_M,
  S400_DEFAULT_MOUNT_M,
  THREAT_PRESETS,
} from '../../data';
import {
  addRadarToState,
  addWaypointToState,
  applyRadarPatch,
  clearWaypointsInState,
  createInitialScenarioState,
  deleteRadarFromState,
  MAX_AWACS_ALT_M,
  MAX_CUSTOM_AGL_M,
  MAX_CUSTOM_MSL_M,
  MAX_CUSTOM_RANGE_KM,
  MAX_RADAR_LABEL_LEN,
  MAX_RADARS,
  MAX_SECTOR_WIDTH_DEG,
  MAX_WAYPOINTS,
  MIN_AWACS_ALT_M,
  MIN_CUSTOM_AGL_M,
  MIN_CUSTOM_MSL_M,
  MIN_CUSTOM_RANGE_KM,
  MIN_SECTOR_WIDTH_DEG,
  resetWaypointsToHotspotDefault,
  selectThreatPresetInState,
  switchTargetToAgl,
  toggleTerrain3DState,
  undoWaypointInState,
  updateRadarInState,
} from '../../state/store';
import { parseNominatimResults } from '../../ui/locationSearch';

describe('scenario store radar CRUD and clamping', () => {
  it('adds radars with unique IDs, selects new site, and enforces MAX_RADARS cap', () => {
    let state = createInitialScenarioState(DEFAULT_HOTSPOT);
    expect(state.radars).toHaveLength(3);

    state = addRadarToState(state, 'barak_8', { lat: 34.0, lng: 78.0 }, 'p-new');
    expect(state.radars).toHaveLength(4);
    expect(state.selectedRadarId).toBe('p-new');
    expect(state.interactionMode.kind).toBe('idle');

    // Fill up to MAX_RADARS and confirm cap holds.
    while (state.radars.length < MAX_RADARS) {
      state = addRadarToState(state, 'qrsam', { lat: 34.0, lng: 78.0 });
    }
    const capped = addRadarToState(state, 's400', { lat: 34.2, lng: 78.2 });
    expect(capped.radars).toHaveLength(MAX_RADARS);
    expect(capped.statusTone).toBe('warning');
  });

  it('toggles S-400 40V6M mast cleanly between 8 m and 40 m', () => {
    const state = createInitialScenarioState(DEFAULT_HOTSPOT);
    const s400 = state.radars.find((r) => r.presetId === 's400');
    expect(s400).toBeDefined();
    if (!s400) return;

    const extended = applyRadarPatch(s400, { mastExtended40V6M: true });
    expect(extended.mastExtended40V6M).toBe(true);
    expect(extended.mountHeightMeters).toBe(S400_40V6M_MOUNT_M);

    const stowed = applyRadarPatch(extended, { mastExtended40V6M: false });
    expect(stowed.mastExtended40V6M).toBe(false);
    expect(stowed.mountHeightMeters).toBe(S400_DEFAULT_MOUNT_M);
  });

  it('clamps directional sector beamwidth (30°–240°) and normalizes azimuth (0°–359°)', () => {
    const base = createInitialScenarioState(DEFAULT_HOTSPOT).radars[0];
    expect(base).toBeDefined();
    if (!base) return;

    const narrow = applyRadarPatch(base, {
      sectorEnabled: true,
      sectorWidthDeg: 5,
      sectorAzimuthDeg: -15,
    });
    expect(narrow.sectorWidthDeg).toBe(MIN_SECTOR_WIDTH_DEG);
    expect(narrow.sectorAzimuthDeg).toBe(345);

    const wide = applyRadarPatch(narrow, { sectorWidthDeg: 300, sectorAzimuthDeg: 360 });
    expect(wide.sectorWidthDeg).toBe(MAX_SECTOR_WIDTH_DEG);
    expect(wide.sectorAzimuthDeg).toBe(0);

    const omni = applyRadarPatch(wide, { sectorEnabled: false });
    expect(omni.sectorEnabled).toBe(false);
    expect(omni.sectorWidthDeg).toBe(360);
  });

  it('clamps AWACS MSL altitude and Custom Radar range, mount mode, and label length', () => {
    let state = createInitialScenarioState(DEFAULT_HOTSPOT);
    state = addRadarToState(state, 'awacs', { lat: 34, lng: 78 }, 'aw-1');
    const awacs = state.radars.find((r) => r.id === 'aw-1');
    expect(awacs).toBeDefined();
    if (!awacs) return;

    expect(applyRadarPatch(awacs, { mountHeightMeters: 1000 }).mountHeightMeters).toBe(
      MIN_AWACS_ALT_M,
    );
    expect(applyRadarPatch(awacs, { mountHeightMeters: 25000 }).mountHeightMeters).toBe(
      MAX_AWACS_ALT_M,
    );

    state = addRadarToState(state, 'custom', { lat: 34, lng: 78 }, 'cu-1');
    const custom = state.radars.find((r) => r.id === 'cu-1');
    expect(custom).toBeDefined();
    if (!custom) return;

    const patchedCustom = applyRadarPatch(custom, {
      label: 'A'.repeat(60),
      refRangeKm: 900,
      mountReference: 'agl',
      mountHeightMeters: 999,
    });
    expect(patchedCustom.label.length).toBe(MAX_RADAR_LABEL_LEN);
    expect(patchedCustom.refRangeKm).toBe(MAX_CUSTOM_RANGE_KM);
    expect(patchedCustom.mountHeightMeters).toBe(MAX_CUSTOM_AGL_M);

    const lowRange = applyRadarPatch(custom, {
      label: '   ',
      refRangeKm: 1,
      mountReference: 'agl',
      mountHeightMeters: 0,
    });
    expect(lowRange.label).toBe('Custom');
    expect(lowRange.refRangeKm).toBe(MIN_CUSTOM_RANGE_KM);
    expect(lowRange.mountHeightMeters).toBe(MIN_CUSTOM_AGL_M);

    const mslCustom = applyRadarPatch(lowRange, { mountReference: 'msl' });
    expect(mslCustom.mountReference).toBe('msl');
    expect(mslCustom.mountHeightMeters).toBeGreaterThanOrEqual(MIN_CUSTOM_MSL_M);
    expect(
      applyRadarPatch(mslCustom, { mountHeightMeters: 90000 }).mountHeightMeters,
    ).toBe(MAX_CUSTOM_MSL_M);
  });

  it('deletes radars cleanly and clears stale reposition mode', () => {
    let state = createInitialScenarioState(DEFAULT_HOTSPOT);
    const firstId = state.radars[0]?.id ?? '';
    state = { ...state, selectedRadarId: firstId, interactionMode: { kind: 'reposition', radarId: firstId } };

    state = deleteRadarFromState(state, firstId);
    expect(state.radars).toHaveLength(2);
    expect(state.selectedRadarId).not.toBe(firstId);
    expect(state.interactionMode.kind).toBe('idle');

    // Non-existent update returns same reference cleanly
    expect(updateRadarInState(state, 'missing-id', { enabled: false })).toBe(state);
  });

  it('switches MSL target mode directly to AGL', () => {
    const initial = createInitialScenarioState(DEFAULT_HOTSPOT);
    const mslState = {
      ...initial,
      target: { ...initial.target, altitudeMeters: 3000, altitudeReference: 'msl' as const },
    };
    const switched = switchTargetToAgl(mslState);
    expect(switched.target.altitudeReference).toBe('agl');
    expect(switched.target.altitudeMeters).toBe(3000);
    expect(switchTargetToAgl(switched)).toBe(switched);
  });
});

describe('parseNominatimResults', () => {
  it('parses valid Nominatim results and ignores malformed entries', () => {
    const parsed = parseNominatimResults([
      {
        lat: '34.1525864',
        lon: '77.5770535',
        display_name: 'Leh, Ladakh, India',
        boundingbox: ['34.10', '34.20', '77.50', '77.65'],
      },
      { lat: 'bad', lon: '77.0', display_name: 'Invalid' },
      { lat: '99.0', lon: '0', display_name: 'Out of bounds' },
      null,
    ]);

    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.label).toBe('Leh');
    expect(parsed[0]?.sublabel).toBe('Ladakh, India');
    expect(parsed[0]?.position.lat).toBeCloseTo(34.1526, 4);
    expect(parsed[0]?.position.lng).toBeCloseTo(77.5771, 4);
    expect(parseNominatimResults({})).toEqual([]);
  });
});

describe('attack vector route & threat preset state helpers', () => {
  it('syncs target altitude, reference mode, and RCS when selecting a threat preset', () => {
    const initial = createInitialScenarioState(DEFAULT_HOTSPOT);
    const playing = { ...initial, isPlaying: true, playbackProgress: 0.55 };

    const stealth = selectThreatPresetInState(playing, 'stealth_jet');
    expect(stealth.threatId).toBe('stealth_jet');
    expect(stealth.target.altitudeMeters).toBe(THREAT_PRESETS.stealth_jet.defaultAltitudeMeters);
    expect(stealth.target.altitudeReference).toBe(
      THREAT_PRESETS.stealth_jet.defaultAltitudeReference,
    );
    expect(stealth.target.rcsM2).toBe(THREAT_PRESETS.stealth_jet.defaultRcsM2);
    expect(stealth.target.rcsPresetId).toBe('stealth_jet');
    expect(stealth.isPlaying).toBe(false);
    expect(stealth.playbackProgress).toBe(0);
  });

  it('adds, undoes, clears, caps at MAX_WAYPOINTS, and resets waypoints cleanly', () => {
    let state = createInitialScenarioState(DEFAULT_HOTSPOT);
    const defaultCount = state.waypoints.length;
    expect(defaultCount).toBeGreaterThanOrEqual(2);

    state = clearWaypointsInState(state);
    expect(state.waypoints).toHaveLength(0);
    expect(state.pathAnalysis).toBeNull();
    expect(undoWaypointInState(state)).toBe(state);

    for (let i = 0; i < MAX_WAYPOINTS + 3; i++) {
      state = addWaypointToState(state, { lat: 34 + i * 0.05, lng: 77 + i * 0.05 });
    }
    expect(state.waypoints).toHaveLength(MAX_WAYPOINTS);

    const afterUndo = undoWaypointInState(state);
    expect(afterUndo.waypoints).toHaveLength(MAX_WAYPOINTS - 1);

    const reset = resetWaypointsToHotspotDefault(afterUndo);
    expect(reset.waypoints).toHaveLength(defaultCount);
    expect(reset.waypoints[0]).toEqual(DEFAULT_HOTSPOT.sampleWaypoints[0]);
  });

  it('defaults terrain3d to false and toggles cleanly via toggleTerrain3DState', () => {
    const initial = createInitialScenarioState(DEFAULT_HOTSPOT);
    expect(initial.terrain3d).toBe(false);

    const enabled = toggleTerrain3DState(initial);
    expect(enabled.terrain3d).toBe(true);
    expect(toggleTerrain3DState(enabled, true)).toBe(enabled);

    const disabled = toggleTerrain3DState(enabled);
    expect(disabled.terrain3d).toBe(false);
  });
});
