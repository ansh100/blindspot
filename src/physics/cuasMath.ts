import { RADAR_PRESETS } from '../data/radarPresets';
import type { PathSample, RadarSite, ThreatProfile } from '../types';
import { haversineDistanceMeters } from './radarMath';

export const CUAS_DRONE_PK = 0.85;
export const CUAS_CRUISE_CIWS_PK = 0.25;
export const CUAS_CRUISE_MAX_RANGE_M = 4000;
export const CUAS_MAX_CEILING_M = 4000;
export const LR_SAM_CONSERVATION_RANGE_KM = 100;

export function isCuasSoftKillBattery(
  radar: Pick<RadarSite, 'presetId' | 'isCuasSoftKill'>,
): boolean {
  return Boolean(radar.isCuasSoftKill ?? RADAR_PRESETS[radar.presetId].isCuasSoftKill);
}

/**
 * Pure Counter-UAS / EW Soft-Kill threat & envelope gate:
 * - Non-C-UAS batteries return `true` (defer to standard SAM/BMD checks).
 * - Against `owa_drone`: full `12 km` soft-kill/AAA dome below `4 km` ceiling.
 * - Against `cruise_missile`: close-in `<= 4 km` terminal CIWS below `4 km` ceiling.
 * - Against supersonic, stealth, fighter, SEAD ARM, and ballistic threats: `false` (0 capability).
 */
export function canCuasEngageThreatAtRange(
  radar: RadarSite,
  threat: ThreatProfile,
  targetAltMsl: number,
  horizDistM: number,
): boolean {
  if (!isCuasSoftKillBattery(radar)) {
    return true;
  }

  const ceilingM = Math.min(CUAS_MAX_CEILING_M, RADAR_PRESETS[radar.presetId].maxCeilingMeters);
  if (targetAltMsl > ceilingM) {
    return false;
  }

  const maxEngM = Math.max(1000, radar.engagementRangeKm * 1000);
  if (threat.id === 'owa_drone') {
    return horizDistM <= maxEngM;
  }
  if (threat.id === 'cruise_missile') {
    return horizDistM <= Math.min(CUAS_CRUISE_MAX_RANGE_M, maxEngM);
  }
  return false;
}

/**
 * Returns the specialized soft-kill / CIWS terminal Pk for a C-UAS dome,
 * or `null` for standard kinetic SAM batteries.
 */
export function resolveCuasTerminalPk(
  radar: Pick<RadarSite, 'presetId' | 'isCuasSoftKill'>,
  threat: ThreatProfile,
): number | null {
  if (!isCuasSoftKillBattery(radar)) {
    return null;
  }
  if (threat.id === 'owa_drone') {
    return CUAS_DRONE_PK;
  }
  if (threat.id === 'cruise_missile') {
    return CUAS_CRUISE_CIWS_PK;
  }
  return 0;
}

/**
 * Checks whether an active Counter-UAS / EW Soft-Kill dome covers an `owa_drone` corridor
 * (within 12 km of the route / final waypoint and holding lock or free capacity), enabling
 * WTA magazine conservation on expensive long-range SAMs (`engagementRangeKm >= 100 km`).
 */
export function hasActiveCuasCoverageForRoute(
  radars: readonly RadarSite[],
  samples: readonly PathSample[],
  threat: ThreatProfile,
  remainingAmmoById?: ReadonlyMap<string, number>,
): boolean {
  if (threat.id !== 'owa_drone' || samples.length === 0) {
    return false;
  }

  for (const radar of radars) {
    if (!radar.enabled || !isCuasSoftKillBattery(radar)) {
      continue;
    }
    if (remainingAmmoById !== undefined && (remainingAmmoById.get(radar.id) ?? 0) <= 0) {
      continue;
    }
    const maxEngM = Math.max(1000, radar.engagementRangeKm * 1000);
    // Check either an active lock sample or proximity to the route/final approach
    for (let i = samples.length - 1; i >= 0; i--) {
      const s = samples[i];
      if (!s) continue;
      if (s.lockingRadarIds.includes(radar.id)) {
        return true;
      }
      if (
        s.targetAltitudeMsl <= CUAS_MAX_CEILING_M &&
        haversineDistanceMeters(radar.position, s.position) <= maxEngM
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Pure WTA magazine-conservation rule:
 * High-cost long-range SAMs (`engagementRangeKm >= 100 km`) hold fire against low-cost
 * `owa_drone` targets whenever a co-located Counter-UAS / EW Soft-Kill dome covers the corridor.
 */
export function shouldLongRangeSamHoldFireForCuas(
  battery: Pick<RadarSite, 'presetId' | 'isCuasSoftKill' | 'engagementRangeKm'>,
  threat: ThreatProfile,
  routeHasActiveCuas: boolean,
): boolean {
  if (!routeHasActiveCuas || threat.id !== 'owa_drone') {
    return false;
  }
  if (isCuasSoftKillBattery(battery)) {
    return false;
  }
  return battery.engagementRangeKm >= LR_SAM_CONSERVATION_RANGE_KM;
}
