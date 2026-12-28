import type { ThreatPresetId, ThreatProfile } from '../types';

export const DECOY_UNIT_COST_USD_K = 50;

export const THREAT_PRESETS: Readonly<Record<ThreatPresetId, ThreatProfile>> = {
  cruise_missile: {
    id: 'cruise_missile',
    name: 'Cruise Missile',
    shortName: 'Cruise',
    speedKmh: 880,
    defaultRcsM2: 0.1,
    defaultAltitudeMeters: 60,
    defaultAltitudeReference: 'agl',
    unitCostUsdK: 1200,
    isExpendable: true,
    description: 'Low-altitude terrain-hugging subsonic penetration missile.',
  },
  stealth_jet: {
    id: 'stealth_jet',
    name: 'Stealth Jet',
    shortName: 'Stealth',
    speedKmh: 1120,
    defaultRcsM2: 0.005,
    defaultAltitudeMeters: 3500,
    defaultAltitudeReference: 'msl',
    unitCostUsdK: 85000,
    isExpendable: false,
    description: 'Very-low-observable tactical strike aircraft.',
  },
  fighter_4_5: {
    id: 'fighter_4_5',
    name: '4.5-Gen Fighter',
    shortName: 'Fighter',
    speedKmh: 1450,
    defaultRcsM2: 3.0,
    defaultAltitudeMeters: 1500,
    defaultAltitudeReference: 'agl',
    unitCostUsdK: 65000,
    isExpendable: false,
    description: 'Fast conventional multirole strike package.',
  },
  owa_drone: {
    id: 'owa_drone',
    name: 'OWA Drone',
    shortName: 'Drone',
    speedKmh: 185,
    defaultRcsM2: 0.05,
    defaultAltitudeMeters: 120,
    defaultAltitudeReference: 'agl',
    unitCostUsdK: 45,
    isExpendable: true,
    description: 'Slow, low-RCS one-way attack loitering munition.',
  },
};

export const THREAT_PRESET_LIST: readonly ThreatProfile[] = [
  THREAT_PRESETS.cruise_missile,
  THREAT_PRESETS.stealth_jet,
  THREAT_PRESETS.fighter_4_5,
  THREAT_PRESETS.owa_drone,
];
