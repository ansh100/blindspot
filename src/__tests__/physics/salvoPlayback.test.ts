import { describe, expect, it } from 'vitest';
import {
  createRadarFromPreset,
  DEFENDED_TARGET_MAP,
  HELP_TOPIC_IDS,
  HELP_TOPICS,
  THREAT_PRESETS,
} from '../../data';
import {
  analyzeAttackPath,
  destinationPoint,
  resolveEffectiveKeepOutKm,
  runMultiPayloadPlayback,
  type ElevationSampler,
} from '../../physics';
import type { AttackAxis, GeoPoint, TargetProfile } from '../../types';

const FLAT_TERRAIN: ElevationSampler = () => 0;

function makeTarget(altitudeMeters = 2000, rcsM2 = 1.0): TargetProfile {
  return {
    altitudeMeters,
    altitudeReference: 'msl',
    rcsM2,
    rcsPresetId: 'custom',
  };
}

describe('Milestone 13A: Deterministic Multi-Payload Salvo Playback & Help Dictionary', () => {
  it('matches single-target deterministic intercept outcome when payloadCount=1, decoyCount=0', () => {
    const basePos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const startPos = destinationPoint(basePos, 0, 110_000);
    const barak = createRadarFromPreset('barak_8', basePos, 'barak-1');
    const threat = THREAT_PRESETS.cruise_missile;
    const target = makeTarget(1500, threat.defaultRcsM2);

    const single = analyzeAttackPath(
      [startPos, basePos],
      [barak],
      target,
      threat,
      FLAT_TERRAIN,
      { networkedIaccs: false, engagementMode: 'active' },
    );
    const salvo = runMultiPayloadPlayback(
      [startPos, basePos],
      [barak],
      target,
      threat,
      { payloadCount: 1, decoyCount: 0, spacingMode: 'tight_3s' },
      FLAT_TERRAIN,
      { networkedIaccs: false, doctrine: '1_shot' },
    );

    expect(single).not.toBeNull();
    expect(salvo).not.toBeNull();
    if (!single || !salvo) return;

    expect(single.verdict.level).toBe('intercepted');
    expect(salvo.payloads).toHaveLength(1);
    expect(salvo.payloads[0]?.outcome).toBe('intercepted');
    expect(salvo.interceptedRealCount).toBe(1);
    expect(salvo.leakerRealCount).toBe(0);
    expect(salvo.interceptorFlights.length).toBeGreaterThanOrEqual(1);
  });

  it('produces real channel/magazine saturation and surviving leakers under a 12-payload tight wave vs single Pantsir-S1', () => {
    const basePos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const startPos = destinationPoint(basePos, 0, 55_000);
    // Pantsir-S1 has 4 fire channels and 12 ready missiles — 12 payloads under 2-shot SSL needs 24 rounds and must saturate!
    const pantsir = createRadarFromPreset('pantsir_shorad', basePos, 'pantsir-sat');
    const threat = THREAT_PRESETS.supersonic_cruise;
    const target = makeTarget(1200, threat.defaultRcsM2);

    const salvo = runMultiPayloadPlayback(
      [startPos, basePos],
      [pantsir],
      target,
      threat,
      { payloadCount: 12, decoyCount: 0, spacingMode: 'tight_3s' },
      FLAT_TERRAIN,
      { doctrine: 'shoot_shoot_look', networkedIaccs: false },
    );

    expect(salvo).not.toBeNull();
    if (!salvo) return;

    expect(salvo.payloads).toHaveLength(12);
    expect(salvo.totalRealPayloads).toBe(12);
    // Pantsir-S1 has 12 ready missiles total, so total SAMs fired cannot exceed 12
    expect(salvo.totalInterceptorsFired).toBeLessThanOrEqual(12);
    expect(salvo.totalInterceptorsFired).toBeGreaterThanOrEqual(4);
    // Multiple distinct payloads were engaged simultaneously
    const targetedPayloadIds = new Set(salvo.interceptorFlights.map((f) => f.targetPayloadId));
    expect(targetedPayloadIds.size).toBeGreaterThanOrEqual(2);
    // Because Pantsir magazine is 12 (max 6 SSL salvos) against 12 payloads, at least 6 leakers MUST survive
    expect(salvo.leakerRealCount).toBeGreaterThanOrEqual(6);
    expect(salvo.interceptedRealCount + salvo.lateKeepOutRealCount + salvo.leakerRealCount).toBe(12);
  });

  it('distributes 6 payloads evenly (3 + 3) across unequal-length 2-Axis Pincer corridors with synchronized TOT', () => {
    const basePos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const northStart = destinationPoint(basePos, 0, 100_000); // 100 km
    const southStart = destinationPoint(basePos, 180, 160_000); // 160 km (longer)

    const barak = createRadarFromPreset('barak_8', basePos, 'barak-tot');
    const threat = THREAT_PRESETS.cruise_missile;
    const target = makeTarget(1500, threat.defaultRcsM2);
    const secondaryAxes: readonly AttackAxis[] = [
      { id: 'axis-2', label: 'Axis 2 (South)', waypoints: [southStart, basePos] },
    ];

    const salvo = runMultiPayloadPlayback(
      [northStart, basePos],
      [barak],
      target,
      threat,
      { payloadCount: 6, decoyCount: 0, spacingMode: 'tight_3s' },
      FLAT_TERRAIN,
      { secondaryAxes, doctrine: '1_shot' },
    );

    expect(salvo).not.toBeNull();
    if (!salvo) return;

    const axis1 = salvo.payloads.filter((p) => p.axisId === 'axis-1');
    const axis2 = salvo.payloads.filter((p) => p.axisId === 'axis-2');
    expect(axis1).toHaveLength(3);
    expect(axis2).toHaveLength(3);

    // Shorter Axis 1 launches later so lead payloads from both axes arrive at the same TOT!
    const lead1 = axis1[0]!;
    const lead2 = axis2[0]!;
    expect(lead1.launchTimeSec).toBeGreaterThan(lead2.launchTimeSec + 100);
    expect(Math.abs(lead1.arrivalTimeSec - lead2.arrivalTimeSec)).toBeLessThan(2);
  });

  it('absorbs SAM channels and interceptors with leading decoys before trailing real weapons', () => {
    const basePos: GeoPoint = { lat: 27.46, lng: 95.12 };
    const startPos = destinationPoint(basePos, 0, 55_000);
    // Pantsir-S1 has 12 ready missiles (6 SSL salvos)
    const pantsir = createRadarFromPreset('pantsir_shorad', basePos, 'pantsir-decoy');
    const threat = THREAT_PRESETS.cruise_missile;
    const target = makeTarget(1200, threat.defaultRcsM2);

    const noDecoys = runMultiPayloadPlayback(
      [startPos, basePos],
      [pantsir],
      target,
      threat,
      { payloadCount: 6, decoyCount: 0, spacingMode: 'staggered_8s' },
      FLAT_TERRAIN,
      { doctrine: 'shoot_shoot_look' },
    );
    const withDecoys = runMultiPayloadPlayback(
      [startPos, basePos],
      [pantsir],
      target,
      threat,
      { payloadCount: 6, decoyCount: 4, spacingMode: 'tight_3s' },
      FLAT_TERRAIN,
      { doctrine: 'shoot_shoot_look' },
    );

    expect(noDecoys).not.toBeNull();
    expect(withDecoys).not.toBeNull();
    if (!noDecoys || !withDecoys) return;

    expect(withDecoys.decoysEngagedCount).toBeGreaterThanOrEqual(2);
    // 4 leading decoys burn 8 of Pantsir's 12 missiles under SSL, forcing real weapon leakers
    expect(withDecoys.leakerRealCount).toBeGreaterThan(noDecoys.leakerRealCount);
  });

  it('flags intercepts inside the 20 km manned-aircraft Keep-Out ring as late_hit_keepout', () => {
    const chabua = DEFENDED_TARGET_MAP['chabua_afs']!;
    const startPos = destinationPoint(chabua.position, 0, 80_000);
    // Point-defense Pantsir-S1 (20 km range) placed at Chabua can only hit inside the 20 km standoff ring
    const pantsir = createRadarFromPreset('pantsir_shorad', chabua.position, 'pantsir-chabua');
    const stealthJet = THREAT_PRESETS.stealth_jet;
    const target = makeTarget(3000, stealthJet.defaultRcsM2);
    const keepOutKm = resolveEffectiveKeepOutKm(chabua, stealthJet, 'threat_aware');
    expect(keepOutKm).toBe(20);

    const salvo = runMultiPayloadPlayback(
      [startPos, chabua.position],
      [pantsir],
      target,
      stealthJet,
      { payloadCount: 2, decoyCount: 0, spacingMode: 'staggered_8s' },
      FLAT_TERRAIN,
      { defendedTarget: chabua, effectiveKeepOutKm: keepOutKm, doctrine: '1_shot' },
    );

    expect(salvo).not.toBeNull();
    if (!salvo) return;

    expect(salvo.interceptedRealCount).toBe(0);
    // Every Pantsir hit happens inside 20 km -> either late_hit_keepout or leaker
    expect(salvo.lateKeepOutRealCount + salvo.leakerRealCount).toBe(2);
  });

  it('defines complete, non-empty contextual help entries for all 21 HelpTopicIds', () => {
    expect(HELP_TOPIC_IDS.length).toBe(21);
    for (const id of HELP_TOPIC_IDS) {
      const entry = HELP_TOPICS[id];
      expect(entry.id).toBe(id);
      expect(entry.title.trim().length).toBeGreaterThan(3);
      expect(entry.summary.trim().length).toBeGreaterThan(25);
      expect(entry.impact.trim().length).toBeGreaterThan(20);
    }
  });
});
