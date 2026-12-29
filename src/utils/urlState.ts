import { compressToEncodedURIComponent, decompressFromEncodedURIComponent } from 'lz-string';
import {
  clampAltitude,
  clampRcs,
  createRadarFromPreset,
  DEFAULT_HOTSPOT,
  HOTSPOT_MAP,
  isHotspotId,
  MAX_LAT,
  MIN_LAT,
  RADAR_PRESETS,
  RCS_PRESETS,
  THREAT_PRESETS,
} from '../data';
import {
  applyRadarPatch,
  MAX_RADARS,
  MAX_WAYPOINTS,
} from '../state/store';
import type {
  AtmospherePreset,
  AttackAxis,
  CompactJammerV1,
  CompactRadarV1,
  CompactScenarioV1,
  CompactSecondaryAxisV1,
  DecodedScenario,
  DecodeUrlStateResult,
  GeoPoint,
  HotspotId,
  RadarPresetId,
  RadarSite,
  RcsPresetId,
  ScenarioCameraSnapshot,
  ShareableScenarioInput,
  StandoffJammer,
  TargetProfile,
  ThreatPresetId,
} from '../types';

export const URL_STATE_PARAM = 's';
export const MAX_ENCODED_STATE_LEN = 16384;
export const MAX_CUSTOM_TITLE_LEN = 60;
export const MIN_ZOOM = 2;
export const MAX_ZOOM = 16;
export const MIN_PITCH = 0;
export const MAX_PITCH = 75;

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeLng(lng: number): number {
  const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  return wrapped === 0 ? 0 : wrapped;
}

function normalizeBearing(bearing: number): number {
  const wrapped = ((((bearing + 180) % 360) + 360) % 360) - 180;
  return wrapped === 0 ? 0 : wrapped;
}

function sanitizeText(input: string, maxLen: number): string {
  // Strip ASCII control characters to keep UI titles and radar labels clean.
  let cleaned = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      cleaned += input[i] ?? '';
    }
  }
  return cleaned.trim().slice(0, maxLen);
}

function sanitizePoint(lat: number, lng: number): GeoPoint {
  return {
    lat: roundTo(clamp(lat, MIN_LAT, MAX_LAT), 5),
    lng: roundTo(normalizeLng(lng), 5),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isRadarPresetId(value: unknown): value is RadarPresetId {
  return typeof value === 'string' && value in RADAR_PRESETS;
}

function isThreatPresetId(value: unknown): value is ThreatPresetId {
  return typeof value === 'string' && value in THREAT_PRESETS;
}

function matchRcsPresetId(rcsM2: number): RcsPresetId {
  for (const preset of RCS_PRESETS) {
    if (Math.abs(preset.rcsM2 - rcsM2) < 1e-6) {
      return preset.id;
    }
  }
  return 'custom';
}

/**
 * Extracts the raw `s=` parameter value from a URL hash string.
 * Returns `null` if no `s` key is present, or the value (including `""` for `#s=`).
 */
export function extractStateParamFromHash(hash: string): string | null {
  const stripped = hash.startsWith('#') ? hash.slice(1) : hash;
  if (stripped.length === 0) {
    return null;
  }

  const segments = stripped.split('&');
  for (const segment of segments) {
    if (segment === URL_STATE_PARAM) {
      return '';
    }
    const prefix = `${URL_STATE_PARAM}=`;
    if (segment.startsWith(prefix)) {
      return segment.slice(prefix.length);
    }
  }
  return null;
}

/**
 * Encodes a scenario snapshot into a compact versioned JSON structure (`v: 1`).
 */
export function encodeScenarioToCompact(input: ShareableScenarioInput): CompactScenarioV1 {
  const title = input.customTitle ? sanitizeText(input.customTitle, MAX_CUSTOM_TITLE_LEN) : '';
  const center = sanitizePoint(input.camera.center.lat, input.camera.center.lng);
  const zoom = roundTo(clamp(input.camera.zoom, MIN_ZOOM, MAX_ZOOM), 2);
  const pitch = roundTo(clamp(input.camera.pitch, MIN_PITCH, MAX_PITCH), 1);
  const bearing = roundTo(normalizeBearing(input.camera.bearing), 1);

  const radars: CompactRadarV1[] = input.radars.slice(0, MAX_RADARS).map((radar) => {
    const pos = sanitizePoint(radar.position.lat, radar.position.lng);
    const label = sanitizeText(radar.label, 36);
    const base: CompactRadarV1 = [
      radar.presetId,
      pos.lng,
      pos.lat,
      radar.enabled ? 1 : 0,
      Math.round(radar.refRangeKm),
      Math.round(radar.mountHeightMeters),
      radar.mountReference === 'msl' ? 'm' : 'a',
      radar.mastExtended40V6M ? 1 : 0,
      radar.sectorEnabled ? 1 : 0,
      Math.round(radar.sectorWidthDeg),
      Math.round(radar.sectorAzimuthDeg),
      label,
    ];
    return base;
  });

  const targetAltM = Math.round(clampAltitude(input.target.altitudeMeters));
  const targetRef: 'a' | 'm' = input.target.altitudeReference === 'msl' ? 'm' : 'a';
  const targetRcs = roundTo(clampRcs(input.target.rcsM2), 4);

  const waypoints: (readonly [number, number])[] = input.waypoints
    .slice(0, MAX_WAYPOINTS)
    .map((wp) => {
      const safe = sanitizePoint(wp.lat, wp.lng);
      return [safe.lng, safe.lat] as const;
    });

  const atCode: 'd' | 'm' | undefined =
    input.atmosphere === 'maritime_ducting'
      ? 'd'
      : input.atmosphere === 'monsoon_rain'
        ? 'm'
        : undefined;

  let ewTuple: CompactJammerV1 | undefined;
  if (input.standoffJammer && input.standoffJammer.enabled) {
    const jp = sanitizePoint(input.standoffJammer.position.lat, input.standoffJammer.position.lng);
    ewTuple = [
      1,
      jp.lng,
      jp.lat,
      Math.round(clamp(input.standoffJammer.altitudeMsl, 1000, 18000)),
      Math.round(clamp(input.standoffJammer.jamPowerKw, 25, 250)),
      Math.round(((input.standoffJammer.azimuthDeg % 360) + 360) % 360) % 360,
      Math.round(clamp(input.standoffJammer.beamWidthDeg, 15, 90)),
    ];
  }

  const slicedRadars = input.radars.slice(0, MAX_RADARS);
  const hasAnyAmbush = slicedRadars.some((r) => r.emconMode === 'ambush');
  const emMask: readonly (0 | 1)[] | undefined = hasAnyAmbush
    ? slicedRadars.map((r) => (r.emconMode === 'ambush' ? 1 : 0))
    : undefined;

  const seadArmCount =
    input.seadArmCount !== undefined && input.seadArmCount > 0
      ? Math.round(clamp(input.seadArmCount, 0, 6))
      : 0;

  const secondaryAxesEncoded: CompactSecondaryAxisV1[] = [];
  for (const ax of (input.secondaryAxes ?? []).slice(0, 3)) {
    const cleanWps = ax.waypoints.slice(0, MAX_WAYPOINTS).map((wp) => {
      const safe = sanitizePoint(wp.lat, wp.lng);
      return [safe.lng, safe.lat] as const;
    });
    if (cleanWps.length >= 2) {
      secondaryAxesEncoded.push([sanitizeText(ax.label, 24) || `Axis ${secondaryAxesEncoded.length + 2}`, cleanWps]);
    }
  }

  const totWindowSec =
    input.totWindowSec !== undefined && Math.round(clamp(input.totWindowSec, 0, 60)) !== 10
      ? Math.round(clamp(input.totWindowSec, 0, 60))
      : undefined;

  const payload: CompactScenarioV1 = {
    v: 1,
    h: input.hotspotId,
    ...(title.length > 0 ? { n: title } : {}),
    c: [center.lng, center.lat, zoom, pitch, bearing, input.camera.is3D ? 1 : 0],
    b: input.showBrochure ? 1 : 0,
    ...(input.networkedIaccs ? { i: 1 as const } : {}),
    ...(atCode !== undefined ? { at: atCode } : {}),
    ...(ewTuple !== undefined ? { ew: ewTuple } : {}),
    ...(input.selfProtectionJamming ? { sp: 1 as const } : {}),
    ...(emMask !== undefined ? { em: emMask } : {}),
    ...(seadArmCount > 0 ? { sa: seadArmCount } : {}),
    ...(secondaryAxesEncoded.length > 0 ? { ax: secondaryAxesEncoded } : {}),
    ...(totWindowSec !== undefined ? { tw: totWindowSec } : {}),
    ...(input.sandboxUnlockFactions ? { sb: 1 as const } : {}),
    ...(input.camera.is3D ? { t3: 1 as const } : {}),
    t: [targetAltM, targetRef, targetRcs],
    r: radars,
    p: {
      th: input.threatId,
      wp: waypoints,
    },
  };

  return payload;
}

/**
 * Serializes a scenario snapshot into a shareable `#s=<lz-string>` URL hash.
 */
export function encodeScenarioToHash(input: ShareableScenarioInput): string {
  const compact = encodeScenarioToCompact(input);
  const json = JSON.stringify(compact);
  const compressed = compressToEncodedURIComponent(json);
  return `#${URL_STATE_PARAM}=${compressed}`;
}

function decodeCamera(raw: unknown): ScenarioCameraSnapshot | null {
  if (!Array.isArray(raw) || raw.length < 3) {
    return null;
  }
  const lng = raw[0];
  const lat = raw[1];
  const zoom = raw[2];
  if (!isFiniteNumber(lng) || !isFiniteNumber(lat) || !isFiniteNumber(zoom)) {
    return null;
  }
  const pitchRaw = isFiniteNumber(raw[3]) ? raw[3] : 0;
  const bearingRaw = isFiniteNumber(raw[4]) ? raw[4] : 0;
  const is3D = raw[5] === 1;

  return {
    center: sanitizePoint(lat, lng),
    zoom: roundTo(clamp(zoom, MIN_ZOOM, MAX_ZOOM), 2),
    pitch: roundTo(clamp(pitchRaw, MIN_PITCH, MAX_PITCH), 1),
    bearing: roundTo(normalizeBearing(bearingRaw), 1),
    is3D,
  };
}

function decodeTarget(raw: unknown): TargetProfile | null {
  if (!Array.isArray(raw) || raw.length < 3) {
    return null;
  }
  const altRaw = raw[0];
  const refRaw = raw[1];
  const rcsRaw = raw[2];
  if (!isFiniteNumber(altRaw) || !isFiniteNumber(rcsRaw)) {
    return null;
  }
  if (refRaw !== 'a' && refRaw !== 'm') {
    return null;
  }
  const altitudeMeters = Math.round(clampAltitude(Math.round(altRaw)));
  const rcsM2 = clampRcs(rcsRaw);
  return {
    altitudeMeters,
    altitudeReference: refRaw === 'm' ? 'msl' : 'agl',
    rcsM2,
    rcsPresetId: matchRcsPresetId(rcsM2),
  };
}

function decodeRadars(raw: unknown): readonly RadarSite[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const decoded: RadarSite[] = [];
  const capped = raw.slice(0, MAX_RADARS);

  for (const entry of capped) {
    if (!Array.isArray(entry) || entry.length < 11) {
      continue;
    }
    const presetId = entry[0];
    const lng = entry[1];
    const lat = entry[2];
    if (!isRadarPresetId(presetId) || !isFiniteNumber(lng) || !isFiniteNumber(lat)) {
      continue;
    }
    const pos = sanitizePoint(lat, lng);
    const id = `shared-site-${decoded.length}`;
    const base = createRadarFromPreset(presetId, pos, id);
    const rawLabel = typeof entry[11] === 'string' ? sanitizeText(entry[11], 36) : '';

    const patched = applyRadarPatch(base, {
      position: pos,
      enabled: entry[3] !== 0,
      refRangeKm: isFiniteNumber(entry[4]) ? entry[4] : undefined,
      mountHeightMeters: isFiniteNumber(entry[5]) ? entry[5] : undefined,
      mountReference: entry[6] === 'm' ? 'msl' : 'agl',
      mastExtended40V6M: entry[7] === 1,
      sectorEnabled: entry[8] === 1,
      sectorWidthDeg: isFiniteNumber(entry[9]) ? entry[9] : undefined,
      sectorAzimuthDeg: isFiniteNumber(entry[10]) ? entry[10] : undefined,
      label: rawLabel.length > 0 ? rawLabel : undefined,
    });
    decoded.push(patched);
  }

  if (raw.length > 0 && decoded.length === 0) {
    return null;
  }
  return decoded;
}

/**
 * Decodes, validates, and safely clamps a `#s=<lz-string>` URL hash into a scenario snapshot.
 * Never throws on malformed or truncated input.
 */
export function decodeScenarioFromHash(hash: string): DecodeUrlStateResult {
  const param = extractStateParamFromHash(hash);
  if (param === null) {
    return { kind: 'none' };
  }
  if (param.length === 0) {
    return { kind: 'corrupted', reason: 'Empty state payload' };
  }
  if (param.length > MAX_ENCODED_STATE_LEN) {
    return { kind: 'corrupted', reason: 'State payload exceeds maximum size' };
  }

  let decompressed: unknown;
  try {
    decompressed = decompressFromEncodedURIComponent(param);
  } catch {
    return { kind: 'corrupted', reason: 'Failed to decompress state payload' };
  }
  if (typeof decompressed !== 'string' || decompressed.length === 0) {
    return { kind: 'corrupted', reason: 'Invalid compressed payload' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(decompressed);
  } catch {
    return { kind: 'corrupted', reason: 'Invalid JSON in state payload' };
  }

  return decodeCompactScenario(parsed);
}

/**
 * Validates and decodes an untrusted CompactScenarioV1 object (used by both URL hash
 * restoration and the local Scenario Library).
 */
export function decodeCompactScenario(parsed: unknown): DecodeUrlStateResult {
  if (!isPlainObject(parsed) || parsed['v'] !== 1) {
    return { kind: 'corrupted', reason: 'Unsupported payload version' };
  }

  const rawCamera = decodeCamera(parsed['c']);
  if (!rawCamera) {
    return { kind: 'corrupted', reason: 'Missing or invalid camera state' };
  }
  const camera: ScenarioCameraSnapshot =
    parsed['t3'] === 1 && !rawCamera.is3D ? { ...rawCamera, is3D: true } : rawCamera;

  const target = decodeTarget(parsed['t']);
  if (!target) {
    return { kind: 'corrupted', reason: 'Missing or invalid target profile' };
  }

  const radarsRaw = decodeRadars(parsed['r']);
  if (!radarsRaw) {
    return { kind: 'corrupted', reason: 'Invalid radar array' };
  }

  const rawEm = Array.isArray(parsed['em']) ? parsed['em'] : null;
  const radars: readonly RadarSite[] = rawEm
    ? radarsRaw.map((radar, idx) => {
        const cat = RADAR_PRESETS[radar.presetId].category;
        if (cat === 'airborne' || cat === 'ewr' || cat === 'c2') {
          return radar;
        }
        return rawEm[idx] === 1 ? { ...radar, emconMode: 'ambush' } : radar;
      })
    : radarsRaw;

  const hotspotId: HotspotId =
    typeof parsed['h'] === 'string' && isHotspotId(parsed['h'])
      ? parsed['h']
      : DEFAULT_HOTSPOT.id;
  const hotspot = HOTSPOT_MAP[hotspotId];

  const customTitleRaw =
    typeof parsed['n'] === 'string' ? sanitizeText(parsed['n'], MAX_CUSTOM_TITLE_LEN) : '';
  const customTitle = customTitleRaw.length > 0 ? customTitleRaw : null;

  const showBrochure = parsed['b'] === 0 ? false : true;
  const networkedIaccs = parsed['i'] === 1;
  const atmosphere: AtmospherePreset =
    parsed['at'] === 'd'
      ? 'maritime_ducting'
      : parsed['at'] === 'm'
        ? 'monsoon_rain'
        : 'standard';

  let standoffJammer: StandoffJammer | null = null;
  const rawEw = parsed['ew'];
  if (
    Array.isArray(rawEw) &&
    rawEw.length >= 7 &&
    isFiniteNumber(rawEw[1]) &&
    isFiniteNumber(rawEw[2]) &&
    isFiniteNumber(rawEw[3]) &&
    isFiniteNumber(rawEw[4]) &&
    isFiniteNumber(rawEw[5]) &&
    isFiniteNumber(rawEw[6])
  ) {
    standoffJammer = {
      enabled: rawEw[0] === 1,
      position: sanitizePoint(rawEw[2], rawEw[1]),
      altitudeMsl: Math.round(clamp(rawEw[3], 1000, 18000)),
      jamPowerKw: Math.round(clamp(rawEw[4], 25, 250)),
      azimuthDeg: Math.round(((rawEw[5] % 360) + 360) % 360) % 360,
      beamWidthDeg: Math.round(clamp(rawEw[6], 15, 90)),
    };
  }
  const selfProtectionJamming = parsed['sp'] === 1;
  const seadArmCount = isFiniteNumber(parsed['sa'])
    ? Math.round(clamp(parsed['sa'], 0, 6))
    : 0;
  const totWindowSec = isFiniteNumber(parsed['tw'])
    ? Math.round(clamp(parsed['tw'], 0, 60))
    : 10;
  const sandboxUnlockFactions = parsed['sb'] === 1;

  let threatId: ThreatPresetId = hotspot.defaultThreatId;
  let waypoints: readonly GeoPoint[] = hotspot.sampleWaypoints.map((wp) => ({ ...wp }));

  const rawPath = parsed['p'];
  if (isPlainObject(rawPath)) {
    if (isThreatPresetId(rawPath['th'])) {
      threatId = rawPath['th'];
    }
    const rawWp = rawPath['wp'];
    if (Array.isArray(rawWp)) {
      const validWaypoints: GeoPoint[] = [];
      for (const pair of rawWp.slice(0, MAX_WAYPOINTS)) {
        if (
          Array.isArray(pair) &&
          pair.length >= 2 &&
          isFiniteNumber(pair[0]) &&
          isFiniteNumber(pair[1])
        ) {
          validWaypoints.push(sanitizePoint(pair[1], pair[0]));
        }
      }
      waypoints = validWaypoints;
    }
  }

  const secondaryAxes: AttackAxis[] = [];
  const rawAx = parsed['ax'];
  if (Array.isArray(rawAx)) {
    for (const item of rawAx.slice(0, 3)) {
      if (!Array.isArray(item) || item.length < 2) continue;
      const rawLabel = typeof item[0] === 'string' ? sanitizeText(item[0], 24) : '';
      const rawPts = item[1];
      if (!Array.isArray(rawPts)) continue;
      const pts: GeoPoint[] = [];
      for (const pair of rawPts.slice(0, MAX_WAYPOINTS)) {
        if (
          Array.isArray(pair) &&
          pair.length >= 2 &&
          isFiniteNumber(pair[0]) &&
          isFiniteNumber(pair[1])
        ) {
          pts.push(sanitizePoint(pair[1], pair[0]));
        }
      }
      if (pts.length >= 2) {
        const idx = secondaryAxes.length + 2;
        secondaryAxes.push({
          id: `axis-${idx}`,
          label: rawLabel || `Axis ${idx}`,
          waypoints: pts,
        });
      }
    }
  }

  const scenario: DecodedScenario = {
    hotspotId,
    customTitle,
    camera,
    showBrochure,
    networkedIaccs,
    atmosphere,
    standoffJammer,
    selfProtectionJamming,
    seadArmCount,
    target,
    radars,
    threatId,
    waypoints,
    secondaryAxes,
    totWindowSec,
    sandboxUnlockFactions,
  };

  return { kind: 'ok', scenario };
}
