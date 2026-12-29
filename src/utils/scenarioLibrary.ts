import {
  buildAttackRouteToTarget,
  createRadarFromPreset,
  DEFENDED_TARGET_MAP,
  findNearestOpposingOrigin,
  HOTSPOT_MAP,
  THREAT_PRESETS,
} from '../data';
import { destinationPoint, initialBearingDeg } from '../physics';
import type { ScenarioState } from '../state/store';
import type {
  CompactScenarioV1,
  FiringDoctrine,
  GeoPoint,
  KeepOutMode,
  ScenarioCameraSnapshot,
} from '../types';
import { decodeCompactScenario, encodeScenarioToCompact } from './urlState';

export const SCENARIO_LIBRARY_STORAGE_KEY = 'blindspot.library.v1';
export const MAX_LIBRARY_RECORDS = 50;

export interface SavedScenarioSimOverrides {
  readonly raidSize?: number;
  readonly decoyCount?: number;
  readonly seadArmCount?: number;
  readonly totWindowSec?: number;
  readonly doctrine?: FiringDoctrine;
  readonly keepOutMode?: KeepOutMode;
}

export interface SavedScenarioRecord {
  readonly id: string;
  readonly title: string;
  readonly notes: string;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
  readonly builtIn?: boolean;
  readonly badge?: string;
  readonly defendedTargetId: string | null;
  readonly compact: CompactScenarioV1;
  readonly simOverrides?: SavedScenarioSimOverrides;
}

export interface LibraryStorageEnvelope {
  readonly schemaVersion: 1;
  readonly records: readonly SavedScenarioRecord[];
}

export interface LibrarySaveResult {
  readonly ok: boolean;
  readonly error?: string;
}

export interface LibraryImportResult {
  readonly ok: boolean;
  readonly importedCount: number;
  readonly skippedCount: number;
  readonly records: readonly SavedScenarioRecord[];
  readonly error?: string;
}

function sanitizeText(raw: string, maxLen: number): string {
  return raw.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function validateSavedRecord(raw: unknown): SavedScenarioRecord | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw['id'] !== 'string' || raw['id'].trim().length === 0) return null;
  if (typeof raw['title'] !== 'string' || raw['title'].trim().length === 0) return null;

  const decoded = decodeCompactScenario(raw['compact']);
  if (decoded.kind !== 'ok') return null;

  const id = sanitizeText(raw['id'], 64);
  const title = sanitizeText(raw['title'], 60);
  const notes = typeof raw['notes'] === 'string' ? sanitizeText(raw['notes'], 240) : '';
  const createdAtIso =
    typeof raw['createdAtIso'] === 'string' ? raw['createdAtIso'] : new Date().toISOString();
  const updatedAtIso =
    typeof raw['updatedAtIso'] === 'string' ? raw['updatedAtIso'] : createdAtIso;
  const defendedTargetId =
    typeof raw['defendedTargetId'] === 'string' && raw['defendedTargetId'] in DEFENDED_TARGET_MAP
      ? raw['defendedTargetId']
      : null;

  const rawOv = raw['simOverrides'];
  let simOverrides: SavedScenarioSimOverrides | undefined;
  if (isPlainObject(rawOv)) {
    const raidSize = typeof rawOv['raidSize'] === 'number' ? rawOv['raidSize'] : undefined;
    const decoyCount = typeof rawOv['decoyCount'] === 'number' ? rawOv['decoyCount'] : undefined;
    const seadArmCount = typeof rawOv['seadArmCount'] === 'number' ? rawOv['seadArmCount'] : undefined;
    const totWindowSec = typeof rawOv['totWindowSec'] === 'number' ? rawOv['totWindowSec'] : undefined;
    const doctrine =
      rawOv['doctrine'] === '1_shot' ||
      rawOv['doctrine'] === 'shoot_look_shoot' ||
      rawOv['doctrine'] === 'shoot_shoot_look'
        ? rawOv['doctrine']
        : undefined;
    const keepOutMode =
      rawOv['keepOutMode'] === 'threat_aware' ||
      rawOv['keepOutMode'] === 'strict_standoff' ||
      rawOv['keepOutMode'] === 'off'
        ? rawOv['keepOutMode']
        : undefined;
    simOverrides = { raidSize, decoyCount, seadArmCount, totWindowSec, doctrine, keepOutMode };
  }

  return {
    id,
    title,
    notes,
    createdAtIso,
    updatedAtIso,
    defendedTargetId,
    compact: raw['compact'] as CompactScenarioV1,
    ...(simOverrides ? { simOverrides } : {}),
  };
}

/**
 * Builds the 3 curated built-in read-only Starter Studies showcasing BlindSpot's full capabilities.
 */
export function buildStarterStudies(): readonly SavedScenarioRecord[] {
  const nowIso = '2026-01-01T00:00:00.000Z';

  // 1. Ladakh Himalayan Masking
  const leh = DEFENDED_TARGET_MAP['leh_afs']!;
  const ladakh = HOTSPOT_MAP.ladakh;
  const study1Compact = encodeScenarioToCompact({
    hotspotId: 'ladakh',
    customTitle: 'Ladakh Himalayan Masking',
    camera: {
      center: leh.position,
      zoom: 7.4,
      pitch: 0,
      bearing: 0,
      is3D: false,
    },
    showBrochure: true,
    networkedIaccs: false,
    atmosphere: 'standard',
    target: {
      altitudeMeters: 150,
      altitudeReference: 'agl',
      rcsM2: THREAT_PRESETS.cruise_missile.defaultRcsM2,
      rcsPresetId: THREAT_PRESETS.cruise_missile.defaultRcsPresetId,
    },
    radars: [
      createRadarFromPreset('s400', destinationPoint(leh.position, 65, 11_000), 'st1-s400', {
        label: 'S-400 Leh',
      }),
      createRadarFromPreset('akash_ng', destinationPoint(leh.position, 130, 5_500), 'st1-akash', {
        label: 'Akash-NG Leh',
      }),
    ],
    threatId: 'cruise_missile',
    waypoints: ladakh.sampleWaypoints,
  });

  // 2. Chabua 3-Tier IADS vs. Supersonic Pincer (2-Axis + SOJ + SEAD + VHF EWR + IACCS C2)
  const chabua = DEFENDED_TARGET_MAP['chabua_afs']!;
  const chabuaOrigin = findNearestOpposingOrigin(chabua);
  const ax1 = buildAttackRouteToTarget(chabuaOrigin, chabua);
  const brg1 = initialBearingDeg(chabua.position, ax1[0]!);
  const oppBrg = (brg1 + 180) % 360;
  const ax2: readonly GeoPoint[] = [
    destinationPoint(chabua.position, oppBrg, 180_000),
    destinationPoint(chabua.position, oppBrg, 90_000),
    chabua.position,
  ];
  const sojPos = destinationPoint(chabua.position, brg1, 135_000);
  const study2Compact = encodeScenarioToCompact({
    hotspotId: 'ladakh',
    customTitle: 'Chabua 3-Tier vs. Supersonic Pincer',
    camera: {
      center: chabua.position,
      zoom: 7.0,
      pitch: 0,
      bearing: 0,
      is3D: false,
    },
    showBrochure: true,
    networkedIaccs: true,
    atmosphere: 'standard',
    standoffJammer: {
      enabled: true,
      position: sojPos,
      altitudeMsl: 10_500,
      jamPowerKw: 120,
      azimuthDeg: Math.round(initialBearingDeg(sojPos, chabua.position)) % 360,
      beamWidthDeg: 35,
    },
    selfProtectionJamming: false,
    seadArmCount: 2,
    totWindowSec: 10,
    target: {
      altitudeMeters: THREAT_PRESETS.supersonic_cruise.defaultAltitudeMeters,
      altitudeReference: THREAT_PRESETS.supersonic_cruise.defaultAltitudeReference,
      rcsM2: THREAT_PRESETS.supersonic_cruise.defaultRcsM2,
      rcsPresetId: THREAT_PRESETS.supersonic_cruise.defaultRcsPresetId,
    },
    radars: [
      createRadarFromPreset('kusha_m2', destinationPoint(chabua.position, brg1, 16_000), 'st2-km2', {
        label: 'Kusha-M2 Chabua',
      }),
      createRadarFromPreset('barak_8', destinationPoint(chabua.position, (brg1 + 70) % 360, 10_000), 'st2-b8', {
        label: 'Barak-8 Chabua',
      }),
      createRadarFromPreset('qrsam', destinationPoint(chabua.position, (brg1 + 290) % 360, 5_000), 'st2-qr', {
        label: 'QRSAM Chabua',
      }),
      createRadarFromPreset('ewr_vhf', destinationPoint(chabua.position, (brg1 + 190) % 360, 22_000), 'st2-ewr', {
        label: 'VHF EWR Dibrugarh',
      }),
      createRadarFromPreset('iaccs_c2', destinationPoint(chabua.position, (brg1 + 225) % 360, 14_000), 'st2-c2', {
        label: 'IACCS C2 Eastern',
      }),
    ],
    threatId: 'supersonic_cruise',
    waypoints: ax1,
    secondaryAxes: [{ id: 'axis-2', label: 'Axis 2 (180°)', waypoints: ax2 }],
  });

  // 3. Arabian Sea Ducting & EMCON Ambush (INS Kadamba Karwar)
  const karwar = DEFENDED_TARGET_MAP['ins_kadamba_karwar']!;
  const seaApproachBrg = 290; // WNW over Arabian Sea
  const karwarRoute: readonly GeoPoint[] = [
    destinationPoint(karwar.position, seaApproachBrg, 190_000),
    destinationPoint(karwar.position, seaApproachBrg, 95_000),
    karwar.position,
  ];
  const study3Compact = encodeScenarioToCompact({
    hotspotId: 'ladakh',
    customTitle: 'Arabian Sea Ducting & EMCON Ambush',
    camera: {
      center: karwar.position,
      zoom: 7.0,
      pitch: 0,
      bearing: 0,
      is3D: false,
    },
    showBrochure: true,
    networkedIaccs: true,
    atmosphere: 'maritime_ducting',
    selfProtectionJamming: true,
    seadArmCount: 3,
    target: {
      altitudeMeters: 1200,
      altitudeReference: 'msl',
      rcsM2: THREAT_PRESETS.stealth_jet.defaultRcsM2,
      rcsPresetId: THREAT_PRESETS.stealth_jet.defaultRcsPresetId,
    },
    radars: [
      createRadarFromPreset('barak_8', destinationPoint(karwar.position, 300, 6_000), 'st3-b8', {
        label: 'Barak-8 Karwar',
        emconMode: 'ambush',
      }),
      createRadarFromPreset('kusha_m2', destinationPoint(karwar.position, 20, 14_000), 'st3-km2', {
        label: 'Kusha-M2 Coastal',
        emconMode: 'ambush',
      }),
      createRadarFromPreset('ewr_vhf', destinationPoint(karwar.position, 100, 18_000), 'st3-ewr', {
        label: 'VHF EWR Western',
      }),
      createRadarFromPreset('iaccs_c2', destinationPoint(karwar.position, 130, 12_000), 'st3-c2', {
        label: 'IACCS C2 Naval',
      }),
    ],
    threatId: 'stealth_jet',
    waypoints: karwarRoute,
  });

  // 4. India Strike on PAF Sargodha (2-Axis Supersonic Cruise + Decoys vs. Pakistan 3-Tier IADS)
  const sargodha = DEFENDED_TARGET_MAP['paf_mushaf_sargodha']!;
  const adampur = DEFENDED_TARGET_MAP['adampur_afs']!;
  const ambala = DEFENDED_TARGET_MAP['ambala_afs']!;
  const sargodhaAx1 = buildAttackRouteToTarget(adampur, sargodha);
  const sargodhaAx2 = buildAttackRouteToTarget(ambala, sargodha);
  const study4Compact = encodeScenarioToCompact({
    hotspotId: 'strike_sargodha',
    customTitle: 'India Strike on PAF Sargodha',
    camera: {
      center: { lat: 31.85, lng: 73.9 },
      zoom: 6.9,
      pitch: 0,
      bearing: 0,
      is3D: false,
    },
    showBrochure: true,
    networkedIaccs: true,
    atmosphere: 'standard',
    seadArmCount: 2,
    totWindowSec: 10,
    target: {
      altitudeMeters: THREAT_PRESETS.supersonic_cruise.defaultAltitudeMeters,
      altitudeReference: THREAT_PRESETS.supersonic_cruise.defaultAltitudeReference,
      rcsM2: THREAT_PRESETS.supersonic_cruise.defaultRcsM2,
      rcsPresetId: THREAT_PRESETS.supersonic_cruise.defaultRcsPresetId,
    },
    radars: [
      createRadarFromPreset('hq9be', destinationPoint(sargodha.position, 270, 14_000), 'st4-hq9be', {
        label: 'HQ-9BE Sargodha',
      }),
      createRadarFromPreset('hq9p', destinationPoint(sargodha.position, 60, 10_000), 'st4-hq9p', {
        label: 'HQ-9/P Kirana',
      }),
      createRadarFromPreset('ly80', destinationPoint(sargodha.position, 140, 6_000), 'st4-ly80', {
        label: 'LY-80 Mushaf',
      }),
      createRadarFromPreset('fm90', destinationPoint(sargodha.position, 20, 2_500), 'st4-fm90', {
        label: 'FM-90 Point Guard',
      }),
    ],
    threatId: 'supersonic_cruise',
    waypoints: sargodhaAx1,
    secondaryAxes: [{ id: 'axis-2', label: 'Axis 2 (Ambala)', waypoints: sargodhaAx2 }],
  });

  // 5. Eastern Europe Layered Shield (Kyiv Patriot PAC-3 + SAMP/T NG + NASAMS-3 + IACCS C2)
  const kyiv = DEFENDED_TARGET_MAP['kyiv_metro']!;
  const kursk = DEFENDED_TARGET_MAP['ru_kursk']!;
  const bryansk = DEFENDED_TARGET_MAP['ru_bryansk']!;
  const kyivAx1 = buildAttackRouteToTarget(bryansk, kyiv);
  const kyivAx2 = buildAttackRouteToTarget(kursk, kyiv);
  const study5Compact = encodeScenarioToCompact({
    hotspotId: 'eastern_europe',
    customTitle: 'Eastern Europe Layered Shield',
    camera: {
      center: { lat: 50.85, lng: 31.55 },
      zoom: 6.7,
      pitch: 0,
      bearing: 0,
      is3D: false,
    },
    showBrochure: true,
    networkedIaccs: true,
    atmosphere: 'standard',
    totWindowSec: 12,
    target: {
      altitudeMeters: 100,
      altitudeReference: 'agl',
      rcsM2: THREAT_PRESETS.cruise_missile.defaultRcsM2,
      rcsPresetId: THREAT_PRESETS.cruise_missile.defaultRcsPresetId,
    },
    radars: [
      createRadarFromPreset('patriot_pac3', destinationPoint(kyiv.position, 230, 10_000), 'st5-pac3', {
        label: 'Patriot PAC-3 Kyiv',
        sectorEnabled: true,
        sectorWidthDeg: 120,
        sectorAzimuthDeg: 45,
      }),
      createRadarFromPreset('sampt_ng', destinationPoint(kyiv.position, 45, 9_000), 'st5-sampt', {
        label: 'SAMP/T NG Dnieper',
      }),
      createRadarFromPreset('nasams3', destinationPoint(kyiv.position, 130, 5_000), 'st5-nasams', {
        label: 'NASAMS-3 Metro',
      }),
      createRadarFromPreset('iaccs_c2', destinationPoint(kyiv.position, 290, 12_000), 'st5-c2', {
        label: 'NATO C2 Relay',
      }),
    ],
    threatId: 'cruise_missile',
    waypoints: kyivAx1,
    secondaryAxes: [{ id: 'axis-2', label: 'Axis 2 (Kursk)', waypoints: kyivAx2 }],
  });

  // 6. Delhi NCR 2-Tier BMD vs. Ballistic Salvo (Swordfish LRTR + AD-2 + AD-1 + S-400 + IACCS C2)
  const delhi = DEFENDED_TARGET_MAP['hq_wac_delhi']!;
  const bmdBearing = 295; // WNW MRBM launch corridor (~380 km -> ~160 km apogee)
  const delhiBmdRoute: readonly GeoPoint[] = [
    destinationPoint(delhi.position, bmdBearing, 380_000),
    destinationPoint(delhi.position, bmdBearing, 190_000),
    delhi.position,
  ];
  const study6Compact = encodeScenarioToCompact({
    hotspotId: 'delhi_ncr',
    customTitle: 'Delhi NCR 2-Tier BMD vs. Ballistic Salvo',
    camera: {
      center: { lat: 29.15, lng: 75.65 },
      zoom: 6.4,
      pitch: 0,
      bearing: 0,
      is3D: false,
    },
    showBrochure: true,
    networkedIaccs: true,
    atmosphere: 'standard',
    target: {
      altitudeMeters: THREAT_PRESETS.mrbm_ballistic.defaultAltitudeMeters,
      altitudeReference: THREAT_PRESETS.mrbm_ballistic.defaultAltitudeReference,
      rcsM2: THREAT_PRESETS.mrbm_ballistic.defaultRcsM2,
      rcsPresetId: THREAT_PRESETS.mrbm_ballistic.defaultRcsPresetId,
    },
    radars: [
      createRadarFromPreset('swordfish_lrtr', destinationPoint(delhi.position, 290, 40_000), 'st6-lrtr', {
        label: 'Swordfish LRTR NCR',
      }),
      createRadarFromPreset('bmd_ad2', destinationPoint(delhi.position, 325, 22_000), 'st6-ad2', {
        label: 'AD-2 Exo-BMD Delhi',
      }),
      createRadarFromPreset('bmd_ad1', destinationPoint(delhi.position, 255, 14_000), 'st6-ad1', {
        label: 'AD-1 Endo-BMD Delhi',
      }),
      createRadarFromPreset('s400', destinationPoint(delhi.position, 115, 10_000), 'st6-s400', {
        label: 'S-400 Terminal NCR',
      }),
      createRadarFromPreset('iaccs_c2', destinationPoint(delhi.position, 165, 15_000), 'st6-c2', {
        label: 'IACCS BMD C2',
      }),
    ],
    threatId: 'mrbm_ballistic',
    waypoints: delhiBmdRoute,
  });

  return [
    {
      id: 'starter-ladakh-masking',
      title: 'Ladakh Himalayan Masking',
      notes: 'Terrain-hugging Cruise Missiles exploiting Indus Valley ridges against Leh AFS S-400 + Akash-NG.',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      builtIn: true,
      badge: 'Starter · Himalayan LOS',
      defendedTargetId: 'leh_afs',
      compact: study1Compact,
      simOverrides: { raidSize: 4, decoyCount: 0, seadArmCount: 0, doctrine: 'shoot_shoot_look' },
    },
    {
      id: 'starter-chabua-pincer',
      title: 'Chabua 3-Tier vs. Supersonic Pincer',
      notes: '2-Axis 180° Supersonic Cruise pincer + SOJ + 2 SEAD ARMs vs. Kusha-M2, Barak-8, QRSAM, VHF EWR & IACCS C2.',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      builtIn: true,
      badge: 'Starter · 2-Axis Pincer + C2',
      defendedTargetId: 'chabua_afs',
      compact: study2Compact,
      simOverrides: { raidSize: 6, decoyCount: 2, seadArmCount: 2, totWindowSec: 10, doctrine: 'shoot_shoot_look' },
    },
    {
      id: 'starter-arabian-sea-emcon',
      title: 'Arabian Sea Ducting & EMCON Ambush',
      notes: 'Maritime ducting (k=2.0) over INS Kadamba Karwar: Stealth Jets + SPJ + 3 SEAD ARMs vs. EMCON Ambush SAMs.',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      builtIn: true,
      badge: 'Starter · Ducting + EMCON',
      defendedTargetId: 'ins_kadamba_karwar',
      compact: study3Compact,
      simOverrides: { raidSize: 4, decoyCount: 0, seadArmCount: 3, doctrine: 'shoot_look_shoot' },
    },
    {
      id: 'starter-india-strike-sargodha',
      title: 'India Strike on PAF Sargodha',
      notes: '2-Axis Supersonic Cruise + Decoys from Adampur & Ambala AFS vs. Pakistan HQ-9BE, HQ-9/P, LY-80 & FM-90.',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      builtIn: true,
      badge: 'Starter · Reversed Strike',
      defendedTargetId: 'paf_mushaf_sargodha',
      compact: study4Compact,
      simOverrides: { raidSize: 6, decoyCount: 2, seadArmCount: 2, totWindowSec: 10, doctrine: 'shoot_shoot_look' },
    },
    {
      id: 'starter-eastern-europe-shield',
      title: 'Eastern Europe Layered Shield',
      notes: 'Kyiv Metro NATO IADS (Patriot PAC-3 + SAMP/T NG + NASAMS-3 + C2) vs. multi-axis Cruise Missile salvo.',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      builtIn: true,
      badge: 'Starter · Global NATO IADS',
      defendedTargetId: 'kyiv_metro',
      compact: study5Compact,
      simOverrides: { raidSize: 8, decoyCount: 2, seadArmCount: 0, totWindowSec: 12, doctrine: 'shoot_shoot_look' },
    },
    {
      id: 'starter-delhi-bmd',
      title: 'Delhi NCR 2-Tier BMD vs. Ballistic Salvo',
      notes: 'Swordfish LRTR, AD-2 Exo-BMD, AD-1 Endo-BMD, S-400 & IACCS C2 intercepting a Mach 8.5 MRBM ballistic arc.',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      builtIn: true,
      badge: 'Starter · Upper-Tier BMD',
      defendedTargetId: 'hq_wac_delhi',
      compact: study6Compact,
      simOverrides: { raidSize: 4, decoyCount: 0, seadArmCount: 0, doctrine: 'shoot_shoot_look' },
    },
  ];
}

export function createLibraryRecordFromState(
  state: ScenarioState,
  camera: ScenarioCameraSnapshot,
  title: string,
  notes = '',
): SavedScenarioRecord {
  const cleanTitle = sanitizeText(title, 60) || state.customTitle || state.hotspot.name;
  const cleanNotes = sanitizeText(notes, 240);
  const nowIso = new Date().toISOString();
  const compact = encodeScenarioToCompact({
    hotspotId: state.hotspot.id,
    customTitle: cleanTitle,
    camera,
    showBrochure: state.showBrochure,
    networkedIaccs: state.networkedIaccs,
    atmosphere: state.atmosphere,
    standoffJammer: state.standoffJammer,
    selfProtectionJamming: state.selfProtectionJamming,
    seadArmCount: state.simConfig.seadArmCount ?? 0,
    totWindowSec: state.simConfig.totWindowSec ?? 10,
    sandboxUnlockFactions: state.sandboxUnlockFactions,
    target: state.target,
    radars: state.radars,
    threatId: state.threatId,
    waypoints: state.waypoints,
    secondaryAxes: state.attackAxes.slice(1).filter((a) => a.waypoints.length >= 2),
  });

  return {
    id: `lib-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    title: cleanTitle,
    notes: cleanNotes,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
    defendedTargetId: state.defendedTargetId,
    compact,
    simOverrides: {
      raidSize: state.simConfig.raidSize,
      decoyCount: state.simConfig.decoyCount,
      seadArmCount: state.simConfig.seadArmCount ?? 0,
      totWindowSec: state.simConfig.totWindowSec ?? 10,
      doctrine: state.simConfig.doctrine,
      keepOutMode: state.simConfig.keepOutMode,
    },
  };
}

export function loadUserLibrary(storage?: Storage): readonly SavedScenarioRecord[] {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return [];
  try {
    const raw = store.getItem(SCENARIO_LIBRARY_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed) || parsed['schemaVersion'] !== 1 || !Array.isArray(parsed['records'])) {
      return [];
    }
    const valid: SavedScenarioRecord[] = [];
    for (const item of parsed['records']) {
      const rec = validateSavedRecord(item);
      if (rec) valid.push(rec);
      if (valid.length >= MAX_LIBRARY_RECORDS) break;
    }
    return valid;
  } catch {
    return [];
  }
}

export function saveUserLibrary(
  records: readonly SavedScenarioRecord[],
  storage?: Storage,
): LibrarySaveResult {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) {
    return { ok: false, error: 'Browser storage is unavailable' };
  }
  const envelope: LibraryStorageEnvelope = {
    schemaVersion: 1,
    records: records.filter((r) => !r.builtIn).slice(0, MAX_LIBRARY_RECORDS),
  };
  try {
    store.setItem(SCENARIO_LIBRARY_STORAGE_KEY, JSON.stringify(envelope));
    return { ok: true };
  } catch (err) {
    const msg =
      err instanceof DOMException && err.name === 'QuotaExceededError'
        ? 'Storage quota exceeded — delete old scenarios or export a backup'
        : 'Failed to persist scenario library';
    return { ok: false, error: msg };
  }
}

export function renameLibraryRecord(
  records: readonly SavedScenarioRecord[],
  id: string,
  newTitle: string,
): readonly SavedScenarioRecord[] {
  const clean = sanitizeText(newTitle, 60);
  if (!clean) return records;
  const nowIso = new Date().toISOString();
  return records.map((r) =>
    r.id === id && !r.builtIn
      ? { ...r, title: clean, updatedAtIso: nowIso, compact: { ...r.compact, n: clean } }
      : r,
  );
}

export function duplicateLibraryRecord(
  records: readonly SavedScenarioRecord[],
  id: string,
): readonly SavedScenarioRecord[] {
  const source = records.find((r) => r.id === id);
  if (!source || records.length >= MAX_LIBRARY_RECORDS) return records;
  const nowIso = new Date().toISOString();
  const copyTitle = sanitizeText(`${source.title} (Copy)`, 60);
  const copy: SavedScenarioRecord = {
    ...source,
    id: `lib-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    title: copyTitle,
    builtIn: false,
    badge: undefined,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
    compact: { ...source.compact, n: copyTitle },
  };
  return [copy, ...records];
}

export function deleteLibraryRecord(
  records: readonly SavedScenarioRecord[],
  id: string,
): readonly SavedScenarioRecord[] {
  return records.filter((r) => r.id !== id);
}

export function exportLibraryJson(records: readonly SavedScenarioRecord[]): string {
  const envelope: LibraryStorageEnvelope = {
    schemaVersion: 1,
    records: records.filter((r) => !r.builtIn),
  };
  return `${JSON.stringify(envelope, null, 2)}\n`;
}

export function importLibraryJson(
  existing: readonly SavedScenarioRecord[],
  jsonText: string,
): LibraryImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      ok: false,
      importedCount: 0,
      skippedCount: 0,
      records: existing,
      error: 'Invalid JSON file',
    };
  }

  const rawList =
    isPlainObject(parsed) && Array.isArray(parsed['records'])
      ? parsed['records']
      : Array.isArray(parsed)
        ? parsed
        : null;
  if (!rawList) {
    return {
      ok: false,
      importedCount: 0,
      skippedCount: 0,
      records: existing,
      error: 'Unsupported library format (expected schemaVersion 1)',
    };
  }

  const existingIds = new Set(existing.map((r) => r.id));
  const imported: SavedScenarioRecord[] = [];
  let skippedCount = 0;

  for (const item of rawList) {
    const valid = validateSavedRecord(item);
    if (!valid) {
      skippedCount += 1;
      continue;
    }
    const uniqueId = existingIds.has(valid.id)
      ? `lib-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`
      : valid.id;
    existingIds.add(uniqueId);
    imported.push({ ...valid, id: uniqueId, builtIn: false });
  }

  const merged = [...imported, ...existing].slice(0, MAX_LIBRARY_RECORDS);
  return {
    ok: true,
    importedCount: imported.length,
    skippedCount,
    records: merged,
  };
}
