import { RADAR_PRESET_LIST, RADAR_PRESETS } from '../data/radarPresets';
import type { OperatorFaction, RadarPreset, RadarPresetId, RadarSite } from '../types';

export const ALL_OPERATOR_FACTIONS: readonly OperatorFaction[] = [
  'india',
  'pakistan',
  'china',
  'nato',
  'russia',
];

export interface FactionDisplayMeta {
  readonly id: OperatorFaction;
  readonly iadsLabel: string;
  readonly shortName: string;
  readonly badgeClass: string;
}

export const FACTION_META: Readonly<Record<OperatorFaction, FactionDisplayMeta>> = {
  india: {
    id: 'india',
    iadsLabel: 'INDIAN IADS',
    shortName: 'India',
    badgeClass: 'bg-emerald-500/15 text-emerald-200 border-emerald-500/45',
  },
  pakistan: {
    id: 'pakistan',
    iadsLabel: 'PAKISTAN IADS',
    shortName: 'Pakistan',
    badgeClass: 'bg-lime-500/15 text-lime-200 border-lime-500/45',
  },
  china: {
    id: 'china',
    iadsLabel: 'PLA IADS',
    shortName: 'China / PLA',
    badgeClass: 'bg-rose-500/15 text-rose-200 border-rose-500/45',
  },
  nato: {
    id: 'nato',
    iadsLabel: 'NATO IADS',
    shortName: 'NATO / Allied',
    badgeClass: 'bg-sky-500/15 text-sky-200 border-sky-500/45',
  },
  russia: {
    id: 'russia',
    iadsLabel: 'RUSSIAN IADS',
    shortName: 'Russia',
    badgeClass: 'bg-amber-500/15 text-amber-200 border-amber-500/45',
  },
};

export function getFactionLabel(faction: OperatorFaction): string {
  return FACTION_META[faction].iadsLabel;
}

/**
 * Pure faction-lock eligibility check enforced across both UI pickers and store reducers.
 * When `sandboxUnlock` is true, every preset is permitted regardless of defending faction.
 */
export function isPresetAllowedForFaction(
  presetId: RadarPresetId,
  defenderFaction: OperatorFaction,
  sandboxUnlock: boolean,
): boolean {
  if (sandboxUnlock) {
    return true;
  }
  const preset = RADAR_PRESETS[presetId];
  return preset.operators.includes(defenderFaction);
}

export function getAllowedPresetsForFaction(
  defenderFaction: OperatorFaction,
  sandboxUnlock: boolean,
): readonly RadarPreset[] {
  if (sandboxUnlock) {
    return RADAR_PRESET_LIST;
  }
  return RADAR_PRESET_LIST.filter((p) => p.operators.includes(defenderFaction));
}

export function getLockedPresetsForFaction(
  defenderFaction: OperatorFaction,
  sandboxUnlock: boolean,
): readonly RadarPreset[] {
  if (sandboxUnlock) {
    return [];
  }
  return RADAR_PRESET_LIST.filter((p) => !p.operators.includes(defenderFaction));
}

export function isRadarCompatibleWithFaction(
  radar: Pick<RadarSite, 'presetId'>,
  defenderFaction: OperatorFaction,
): boolean {
  return RADAR_PRESETS[radar.presetId].operators.includes(defenderFaction);
}

export function getDefaultOptimizerPresetForFaction(faction: OperatorFaction): RadarPresetId {
  switch (faction) {
    case 'india':
      return 'qrsam';
    case 'pakistan':
      return 'ly80';
    case 'china':
      return 'hq16b';
    case 'nato':
      return 'nasams3';
    case 'russia':
      return 'pantsir_shorad';
  }
}

export function getOptimizerPresetsForFaction(
  defenderFaction: OperatorFaction,
  sandboxUnlock: boolean,
): readonly RadarPresetId[] {
  const groundSams = RADAR_PRESET_LIST.filter(
    (p) =>
      p.category === 'long_sam' ||
      p.category === 'medium_sam' ||
      p.category === 'shorad',
  );
  const filtered = sandboxUnlock
    ? groundSams
    : groundSams.filter((p) => p.operators.includes(defenderFaction));
  return filtered.map((p) => p.id);
}
