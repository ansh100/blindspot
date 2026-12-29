import { describe, expect, it } from 'vitest';
import {
  clampAltitude,
  clampRcs,
  createRadarFromPreset,
  DEFAULT_HOTSPOT,
  HOTSPOT_MAP,
  HOTSPOTS,
  isHotspotId,
  isValidGeoPoint,
  MAX_ALTITUDE_M,
  MAX_RCS_M2,
  MIN_ALTITUDE_M,
  MIN_RCS_M2,
  normalizeAzimuth,
  RADAR_PRESET_LIST,
  RADAR_PRESETS,
  RCS_PRESET_MAP,
  RCS_PRESETS,
  S400_DEFAULT_MOUNT_M,
  THREAT_PRESET_LIST,
  THREAT_PRESETS,
  validateHotspotPreset,
  validateRadarPreset,
} from '../../data';

describe('radar presets', () => {
  it('defines all 35 unique radar, BMD, C-UAS & C2 presets with valid specifications', () => {
    expect(RADAR_PRESET_LIST).toHaveLength(35);
    const ids = new Set(RADAR_PRESET_LIST.map((p) => p.id));
    expect(ids.size).toBe(35);

    for (const preset of RADAR_PRESET_LIST) {
      expect(validateRadarPreset(preset)).toBe(true);
      expect(preset.operators.length).toBeGreaterThan(0);
    }
    expect(RADAR_PRESETS.iaccs_c2.category).toBe('c2');
    expect(RADAR_PRESETS.iaccs_c2.datalinkRangeKm).toBe(280);
  });

  it('configures S-400 40V6M mast, Patriot 120° sector, and AWACS MSL mount', () => {
    expect(RADAR_PRESETS.s400.supports40V6MMast).toBe(true);
    expect(RADAR_PRESETS.s400.defaultMountHeightMeters).toBe(S400_DEFAULT_MOUNT_M);
    expect(RADAR_PRESETS.patriot_pac3.defaultSectorWidthDeg).toBe(120);
    expect(RADAR_PRESETS.patriot_pac3.supportsSectorRotation).toBe(true);
    expect(RADAR_PRESETS.awacs.mountReference).toBe('msl');
    expect(RADAR_PRESETS.awacs.defaultMountHeightMeters).toBeGreaterThanOrEqual(8000);
  });

  it('creates RadarSite instances with preset defaults and overrides', () => {
    const patriot = createRadarFromPreset(
      'patriot_pac3',
      { lat: 24.1, lng: 120.5 },
      'site-1',
      { sectorAzimuthDeg: 280 },
    );
    expect(patriot.id).toBe('site-1');
    expect(patriot.presetId).toBe('patriot_pac3');
    expect(patriot.sectorEnabled).toBe(true);
    expect(patriot.sectorWidthDeg).toBe(120);
    expect(patriot.sectorAzimuthDeg).toBe(280);
    expect(patriot.enabled).toBe(true);

    const s400 = createRadarFromPreset('s400', { lat: 34.1, lng: 77.5 }, 'site-2');
    expect(s400.sectorEnabled).toBe(false);
    expect(s400.sectorWidthDeg).toBe(360);
    expect(s400.mastExtended40V6M).toBe(false);
  });
});

describe('RCS and threat presets', () => {
  it('defines 5 unique positive RCS presets including 1.0 m² reference', () => {
    expect(RCS_PRESETS).toHaveLength(5);
    const ids = new Set(RCS_PRESETS.map((r) => r.id));
    expect(ids.size).toBe(5);
    for (const preset of RCS_PRESETS) {
      expect(preset.rcsM2).toBeGreaterThanOrEqual(MIN_RCS_M2);
      expect(preset.rcsM2).toBeLessThanOrEqual(MAX_RCS_M2);
      expect(RCS_PRESET_MAP[preset.id].rcsM2).toBe(preset.rcsM2);
    }
    expect(RCS_PRESET_MAP.reference_1m2.rcsM2).toBe(1.0);
  });

  it('defines 8 unique threat profiles including SEAD ARM & ballistic missiles with valid speeds and defaults', () => {
    expect(THREAT_PRESET_LIST).toHaveLength(8);
    const ids = new Set(THREAT_PRESET_LIST.map((t) => t.id));
    expect(ids.size).toBe(8);
    for (const threat of THREAT_PRESET_LIST) {
      expect(threat.speedKmh).toBeGreaterThan(0);
      expect(threat.defaultRcsM2).toBeGreaterThanOrEqual(MIN_RCS_M2);
      expect(threat.defaultAltitudeMeters).toBeGreaterThanOrEqual(MIN_ALTITUDE_M);
      expect(threat.defaultAltitudeMeters).toBeLessThanOrEqual(MAX_ALTITUDE_M);
      expect(THREAT_PRESETS[threat.id].name).toBe(threat.name);
    }
    expect(THREAT_PRESETS.sead_arm.speedKmh).toBe(4400);
    expect(THREAT_PRESETS.sead_arm.isExpendable).toBe(true);
  });
});

describe('hotspot presets', () => {
  it('defines 11 curated regional and global hotspots with valid radar sites and waypoints', () => {
    expect(HOTSPOTS).toHaveLength(11);
    const ids = new Set(HOTSPOTS.map((h) => h.id));
    expect(ids.size).toBe(11);

    for (const hotspot of HOTSPOTS) {
      expect(validateHotspotPreset(hotspot)).toBe(true);
      expect(isHotspotId(hotspot.id)).toBe(true);
      expect(HOTSPOT_MAP[hotspot.id].name).toBe(hotspot.name);
    }

    expect(DEFAULT_HOTSPOT.id).toBe('ladakh');
    expect(isHotspotId('unknown_theater')).toBe(false);
  });
});

describe('validation helpers', () => {
  it('validates Web Mercator geographic bounds', () => {
    expect(isValidGeoPoint({ lat: 34.02, lng: 78.35 })).toBe(true);
    expect(isValidGeoPoint({ lat: -85.0511, lng: -180 })).toBe(true);
    expect(isValidGeoPoint({ lat: 85.0511, lng: 180 })).toBe(true);
    expect(isValidGeoPoint({ lat: 86, lng: 0 })).toBe(false);
    expect(isValidGeoPoint({ lat: 0, lng: 181 })).toBe(false);
    expect(isValidGeoPoint({ lat: Number.NaN, lng: 0 })).toBe(false);
    expect(isValidGeoPoint({ lat: 0, lng: Number.POSITIVE_INFINITY })).toBe(false);
  });

  it('normalizes azimuths into [0, 360)', () => {
    expect(normalizeAzimuth(0)).toBe(0);
    expect(normalizeAzimuth(360)).toBe(0);
    expect(normalizeAzimuth(450)).toBe(90);
    expect(normalizeAzimuth(-30)).toBe(330);
    expect(normalizeAzimuth(-360)).toBe(0);
    expect(normalizeAzimuth(Number.NaN)).toBe(0);
  });

  it('clamps altitude and RCS safely', () => {
    expect(clampAltitude(10)).toBe(MIN_ALTITUDE_M);
    expect(clampAltitude(20000)).toBe(MAX_ALTITUDE_M);
    expect(clampAltitude(450)).toBe(450);
    expect(clampAltitude(Number.NaN)).toBe(MIN_ALTITUDE_M);

    expect(clampRcs(0.0001)).toBe(MIN_RCS_M2);
    expect(clampRcs(500)).toBe(MAX_RCS_M2);
    expect(clampRcs(0.1)).toBe(0.1);
    expect(clampRcs(Number.NaN)).toBe(1.0);
  });
});
