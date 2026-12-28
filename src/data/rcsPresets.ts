import type { RcsPreset } from '../types';

export const RCS_PRESETS: readonly RcsPreset[] = [
  {
    id: 'stealth_jet',
    name: 'Stealth Fighter',
    shortName: '0.005 m²',
    rcsM2: 0.005,
    description: 'Low-observable VLO aspect (frontal sector)',
  },
  {
    id: 'owa_drone',
    name: 'OWA Drone',
    shortName: '0.05 m²',
    rcsM2: 0.05,
    description: 'Compact composite one-way attack UAV',
  },
  {
    id: 'cruise_missile',
    name: 'Cruise Missile',
    shortName: '0.1 m²',
    rcsM2: 0.1,
    description: 'Terrain-following subsonic land-attack missile',
  },
  {
    id: 'reference_1m2',
    name: 'Reference Target',
    shortName: '1.0 m²',
    rcsM2: 1.0,
    description: 'Standard radar brochure reference cross-section',
  },
  {
    id: 'fighter_4_5',
    name: '4.5-Gen Fighter',
    shortName: '3.0 m²',
    rcsM2: 3.0,
    description: 'Tactical multirole fighter with external pylons',
  },
];

export const RCS_PRESET_MAP: Readonly<Record<RcsPreset['id'], RcsPreset>> = {
  stealth_jet: RCS_PRESETS[0]!,
  owa_drone: RCS_PRESETS[1]!,
  cruise_missile: RCS_PRESETS[2]!,
  reference_1m2: RCS_PRESETS[3]!,
  fighter_4_5: RCS_PRESETS[4]!,
};
