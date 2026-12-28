import { describe, expect, it } from 'vitest';
import { createRadarFromPreset, THREAT_PRESETS } from '../../data';
import {
  analyzeAttackPath,
  canSamReceiveRemoteCue,
  destinationPoint,
  evaluateIaccsConnectivity,
  haversineDistanceMeters,
  runMonteCarloSimulation,
  type ElevationSampler,
} from '../../physics';
import {
  addAttackAxisInState,
  addWaypointToState,
  applyQuickPincerInState,
  createInitialScenarioState,
  getActiveAxisWaypoints,
  selectAttackAxisInState,
} from '../../state/store';
import { HOTSPOT_MAP } from '../../data';
import type { AttackAxis, GeoPoint, MonteCarloConfig, TargetProfile } from '../../types';
import { decodeScenarioFromHash, encodeScenarioToHash } from '../../utils/urlState';

const FLAT_TERRAIN: ElevationSampler = () => 0;

function makeTarget(altitudeMeters = 3000, rcsM2 = 1.0): TargetProfile {
  return {
    altitudeMeters,
    altitudeReference: 'msl',
    rcsM2,
    rcsPresetId: 'custom',
  };
}

function makeSimConfig(overrides: Partial<MonteCarloConfig> = {}): MonteCarloConfig {
  return {
    trials: 100,
    seed: 2026,
    raidSize: 6,
    decoyCount: 0,
    arrivalMode: 'simultaneous_salvo',
    staggerIntervalSec: 12,
    doctrine: 'shoot_shoot_look',
    enforceKeepOut: true,
    keepOutMode: 'threat_aware',
    networkedIaccs: true,
    seadArmCount: 0,
    totWindowSec: 10,
    ...overrides,
  };
}

describe('Multi-Axis Coordinated Pincer Raids & Shared-Battery Contention', () => {
  it('exploits directional Patriot PAC-3 (120°) sector blind rear on a 2-Axis 180° pincer and reports per-axis metrics', () => {
    const basePos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const northStart = destinationPoint(basePos, 0, 120_000); // 120 km north
    const southStart = destinationPoint(basePos, 180, 180_000); // unequal length: 180 km south

    // Patriot PAC-3 facing due North (0°, 120° sector) covers Axis 1 but is blind to Axis 2 (South)
    const patriot = createRadarFromPreset('patriot_pac3', basePos, 'pac3-north', {
      sectorEnabled: true,
      sectorWidthDeg: 120,
      sectorAzimuthDeg: 0,
    });
    const threat = THREAT_PRESETS.cruise_missile;
    const target = makeTarget(1500, threat.defaultRcsM2);

    const singleAxis = runMonteCarloSimulation(
      [northStart, basePos],
      [patriot],
      target,
      threat,
      null,
      makeSimConfig({ raidSize: 6, trials: 100 }),
      FLAT_TERRAIN,
    );

    const secondaryAxes: readonly AttackAxis[] = [
      { id: 'axis-2', label: 'Axis 2 (South)', waypoints: [southStart, basePos] },
    ];
    const pincer = runMonteCarloSimulation(
      [northStart, basePos],
      [patriot],
      target,
      threat,
      null,
      makeSimConfig({ raidSize: 6, trials: 100, totWindowSec: 8 }),
      FLAT_TERRAIN,
      { secondaryAxes },
    );

    expect(singleAxis).not.toBeNull();
    expect(pincer).not.toBeNull();
    if (!singleAxis || !pincer) return;

    expect(singleAxis.axisResults).toBeUndefined();
    expect(pincer.axisResults).toHaveLength(2);
    expect(pincer.axisResults?.[0]?.weaponsAllocated).toBe(3);
    expect(pincer.axisResults?.[1]?.weaponsAllocated).toBe(3);

    // Axis 2 approaches Patriot's blind southern rear -> 100% penetration on Axis 2
    expect(pincer.axisResults?.[1]?.penetrationRatePct).toBe(100);
    expect(pincer.penetrationRatePct).toBeGreaterThan(singleAxis.penetrationRatePct);
  });

  it('routes active-axis editing through getActiveAxisWaypoints while keeping Axis 1 synced to waypoints', () => {
    let state = createInitialScenarioState(HOTSPOT_MAP.ladakh);
    const origAx1 = state.waypoints;
    expect(getActiveAxisWaypoints(state)).toEqual(origAx1);

    // Quick Pincer preserves existing Axis 1 and adds opposing Axis 2
    state = applyQuickPincerInState(state, 2);
    expect(state.attackAxes).toHaveLength(2);
    expect(state.waypoints).toEqual(origAx1);

    // Switching to Axis 2 lets map edits modify Axis 2 without touching Axis 1
    state = selectAttackAxisInState(state, 'axis-2');
    const prevAx2Len = getActiveAxisWaypoints(state).length;
    state = addWaypointToState(state, { lat: 34.5, lng: 77.8 });
    expect(getActiveAxisWaypoints(state)).toHaveLength(prevAx2Len + 1);
    expect(state.waypoints).toEqual(origAx1);

    // Manual + Add Axis creates Axis 3 and selects it
    state = addAttackAxisInState(state);
    expect(state.attackAxes).toHaveLength(3);
    expect(state.activeAxisId).toBe('axis-3');
    expect(getActiveAxisWaypoints(state)).toHaveLength(0);
  });
});

describe('Explicit IACCS C2 / Relay Nodes & Mid-Trial Survivability', () => {
  it('preserves M8–M11 zero-regression abstract IACCS when 0 C2 nodes exist, and enforces 280 km multi-hop graph when C2 nodes are placed', () => {
    const samPos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const ewrPos = destinationPoint(samPos, 90, 400_000); // 400 km east
    const sam = createRadarFromPreset('barak_8', samPos, 'sam-1');
    const ewr = createRadarFromPreset('ewr_vhf', ewrPos, 'ewr-1');

    // 0 C2 nodes -> abstract IACCS (zero regression)
    const abstractConn = evaluateIaccsConnectivity([sam, ewr]);
    expect(abstractConn.explicitC2Mode).toBe(false);
    expect(canSamReceiveRemoteCue(abstractConn, sam.id, [ewr.id])).toBe(true);

    // 1 out-of-range C2 node (> 280 km from EWR) -> denies remote cueing
    const nearC2 = createRadarFromPreset('iaccs_c2', destinationPoint(samPos, 90, 50_000), 'c2-west');
    const disconnected = evaluateIaccsConnectivity([sam, ewr, nearC2]);
    expect(disconnected.explicitC2Mode).toBe(true);
    expect(canSamReceiveRemoteCue(disconnected, sam.id, [ewr.id])).toBe(false);

    // Adding a 2nd relay C2 node bridges the 400 km gap via multi-hop C2 <-> C2 relay!
    const relayC2 = createRadarFromPreset('iaccs_c2', destinationPoint(samPos, 90, 260_000), 'c2-east');
    const bridged = evaluateIaccsConnectivity([sam, ewr, nearC2, relayC2]);
    expect(bridged.explicitC2Mode).toBe(true);
    expect(canSamReceiveRemoteCue(bridged, sam.id, [ewr.id])).toBe(true);

    // Suppressing the relay node breaks the bridge again
    const degraded = evaluateIaccsConnectivity([sam, ewr, nearC2, relayC2], new Set(['c2-east']));
    expect(canSamReceiveRemoteCue(degraded, sam.id, [ewr.id])).toBe(false);
  });

  it('enforces C2 connectivity parity in deterministic analyzeAttackPath and degrades C2 mid-trial under SEAD ARMs', () => {
    const samPos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const startPos = destinationPoint(samPos, 0, 100_000);
    // Tall 4,500 m ridge 15 km north masks the valley SAM organically, while an AWACS at 9 km MSL sees over it
    const valleyTerrain: ElevationSampler = (pt) => {
      const dKm = haversineDistanceMeters(samPos, pt) / 1000;
      return dKm >= 10 && dKm <= 20 ? 4500 : 0;
    };

    const sam = createRadarFromPreset('barak_8', samPos, 'sam-valley');
    const awacs = createRadarFromPreset('awacs', destinationPoint(samPos, 90, 40_000), 'awacs-cue');
    const threat = THREAT_PRESETS.fighter_4_5;
    const target = makeTarget(3000, threat.defaultRcsM2);

    // Far-away C2 node (600 km south) disconnects SAM from AWACS in deterministic Attack path
    const farC2 = createRadarFromPreset('iaccs_c2', destinationPoint(samPos, 180, 600_000), 'c2-far');
    const resDisconnected = analyzeAttackPath(
      [startPos, samPos],
      [sam, awacs, farC2],
      target,
      threat,
      valleyTerrain,
      { networkedIaccs: true },
    );
    expect(resDisconnected).not.toBeNull();
    const remoteLocksFar = (resDisconnected?.samples ?? []).filter((s) =>
      s.remoteLockingRadarIds.includes(sam.id),
    ).length;
    expect(remoteLocksFar).toBe(0);

    // Nearby C2 node (20 km) connects SAM + AWACS -> enables remote locks!
    const nearC2 = createRadarFromPreset('iaccs_c2', destinationPoint(samPos, 180, 20_000), 'c2-near');
    const resConnected = analyzeAttackPath(
      [startPos, samPos],
      [sam, awacs, nearC2],
      target,
      threat,
      valleyTerrain,
      { networkedIaccs: true },
    );
    expect(resConnected).not.toBeNull();
    const remoteLocksNear = (resConnected?.samples ?? []).filter((s) =>
      s.remoteLockingRadarIds.includes(sam.id),
    ).length;
    expect(remoteLocksNear).toBeGreaterThan(0);

    // Under SEAD ARMs (4 ARMs), nearby C2 node is targeted -> c2DegradedTrialPct > 0
    const mcSead = runMonteCarloSimulation(
      [startPos, samPos],
      [sam, awacs, nearC2],
      target,
      threat,
      null,
      makeSimConfig({ seadArmCount: 4, raidSize: 4, trials: 100, networkedIaccs: true }),
      valleyTerrain,
    );
    expect(mcSead).not.toBeNull();
    expect(mcSead?.c2DegradedTrialPct ?? 0).toBeGreaterThan(20);
  });

  it('round-trips secondary axes (ax), totWindowSec (tw), and iaccs_c2 nodes in #s= URL hashes', () => {
    const basePos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const sam = createRadarFromPreset('barak_8', basePos, 'b8-1');
    const c2 = createRadarFromPreset('iaccs_c2', destinationPoint(basePos, 180, 15_000), 'c2-1');
    const ax1 = [destinationPoint(basePos, 0, 120_000), basePos];
    const ax2: AttackAxis = {
      id: 'axis-2',
      label: 'Axis 2 (180°)',
      waypoints: [destinationPoint(basePos, 180, 140_000), basePos],
    };

    const hash = encodeScenarioToHash({
      hotspotId: 'ladakh',
      camera: { center: basePos, zoom: 7.0, pitch: 0, bearing: 0, is3D: false },
      showBrochure: true,
      networkedIaccs: true,
      target: makeTarget(3000, 1.0),
      radars: [sam, c2],
      threatId: 'supersonic_cruise',
      waypoints: ax1,
      secondaryAxes: [ax2],
      totWindowSec: 25,
    });

    const decoded = decodeScenarioFromHash(hash);
    expect(decoded.kind).toBe('ok');
    if (decoded.kind !== 'ok') return;

    expect(decoded.scenario.radars[1]?.presetId).toBe('iaccs_c2');
    expect(decoded.scenario.secondaryAxes).toHaveLength(1);
    expect(decoded.scenario.secondaryAxes[0]?.label).toBe('Axis 2 (180°)');
    expect(decoded.scenario.totWindowSec).toBe(25);
  });
});
