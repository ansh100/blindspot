import type { DefenseTemplateId, OperatorFaction, RadarPresetId } from '../types';

export interface DefenseTemplateSiteSpec {
  readonly presetId: RadarPresetId;
  readonly labelPrefix: string;
  readonly offsetDistM: number;
  /** Offset added to inbound threat bearing (degrees) to place the site around the target */
  readonly bearingOffsetDeg: number;
  /** Whether directional sector azimuth should point along the inbound threat bearing */
  readonly orientToThreat?: boolean;
}

export interface DefenseTemplateSpec {
  readonly id: DefenseTemplateId;
  readonly faction: OperatorFaction;
  readonly shortLabel: string;
  readonly buttonLabel: string;
  readonly toastLabel: string;
  readonly sites: readonly DefenseTemplateSiteSpec[];
}

export const DEFENSE_TEMPLATES: Readonly<Record<DefenseTemplateId, DefenseTemplateSpec>> = {
  // ── India ──────────────────────────────────────────────────────────────────
  standard_2_tier: {
    id: 'standard_2_tier',
    faction: 'india',
    shortLabel: '2-Tier (S-400 + Akash)',
    buttonLabel: 'Quick-Deploy Defense (S-400 + Akash-NG)',
    toastLabel: 'S-400 + Akash-NG',
    sites: [
      { presetId: 's400', labelPrefix: 'S-400', offsetDistM: 12_000, bearingOffsetDeg: 0 },
      { presetId: 'akash_ng', labelPrefix: 'Akash-NG', offsetDistM: 6_000, bearingOffsetDeg: 75 },
    ],
  },
  indigenous_3_tier: {
    id: 'indigenous_3_tier',
    faction: 'india',
    shortLabel: '3-Tier (Kusha+Barak+QR)',
    buttonLabel: 'Deploy Indigenous 3-Tier (Kusha-M2 + Barak-8 + QRSAM)',
    toastLabel: 'Kusha-M2 + Barak-8 + QRSAM',
    sites: [
      { presetId: 'kusha_m2', labelPrefix: 'Kusha-M2', offsetDistM: 18_000, bearingOffsetDeg: 0 },
      { presetId: 'barak_8', labelPrefix: 'Barak-8', offsetDistM: 10_000, bearingOffsetDeg: 65 },
      { presetId: 'qrsam', labelPrefix: 'QRSAM', offsetDistM: 4_500, bearingOffsetDeg: -65 },
    ],
  },

  // ── Pakistan ───────────────────────────────────────────────────────────────
  pak_3_tier: {
    id: 'pak_3_tier',
    faction: 'pakistan',
    shortLabel: 'Pak 3-Tier (HQ9BE+9P+LY80)',
    buttonLabel: 'Deploy Pak 3-Tier IADS (HQ-9BE + HQ-9/P + LY-80 + FM-90)',
    toastLabel: 'HQ-9BE + HQ-9/P + LY-80 + FM-90',
    sites: [
      { presetId: 'hq9be', labelPrefix: 'HQ-9BE', offsetDistM: 16_000, bearingOffsetDeg: 180 },
      { presetId: 'hq9p', labelPrefix: 'HQ-9/P', offsetDistM: 10_000, bearingOffsetDeg: 30 },
      { presetId: 'ly80', labelPrefix: 'LY-80', offsetDistM: 6_000, bearingOffsetDeg: -30 },
      { presetId: 'fm90', labelPrefix: 'FM-90', offsetDistM: 2_500, bearingOffsetDeg: 0 },
    ],
  },
  pak_airbase_shield: {
    id: 'pak_airbase_shield',
    faction: 'pakistan',
    shortLabel: 'PAF Shield (HQ9P+LY80+FM90)',
    buttonLabel: 'Deploy PAF Airbase Shield (HQ-9/P + LY-80 + FM-90)',
    toastLabel: 'HQ-9/P + LY-80 + FM-90',
    sites: [
      { presetId: 'hq9p', labelPrefix: 'HQ-9/P', offsetDistM: 12_000, bearingOffsetDeg: 180 },
      { presetId: 'ly80', labelPrefix: 'LY-80', offsetDistM: 6_000, bearingOffsetDeg: 25 },
      { presetId: 'fm90', labelPrefix: 'FM-90', offsetDistM: 2_500, bearingOffsetDeg: -25 },
    ],
  },

  // ── China / PLA ────────────────────────────────────────────────────────────
  pla_western_iads: {
    id: 'pla_western_iads',
    faction: 'china',
    shortLabel: 'PLA Western (S400+9B+22+16B)',
    buttonLabel: 'Deploy PLA Western IADS (S-400 + HQ-9B + HQ-22 + HQ-16B)',
    toastLabel: 'S-400 + HQ-9B + HQ-22 + HQ-16B',
    sites: [
      { presetId: 's400', labelPrefix: 'S-400', offsetDistM: 15_000, bearingOffsetDeg: 180 },
      { presetId: 'hq9b', labelPrefix: 'HQ-9B', offsetDistM: 11_000, bearingOffsetDeg: 35 },
      { presetId: 'hq22', labelPrefix: 'HQ-22', offsetDistM: 8_000, bearingOffsetDeg: -35 },
      { presetId: 'hq16b', labelPrefix: 'HQ-16B', offsetDistM: 4_500, bearingOffsetDeg: 0 },
    ],
  },
  pla_plateau_layered: {
    id: 'pla_plateau_layered',
    faction: 'china',
    shortLabel: 'PLA Plateau (HQ9B+16B+EWR)',
    buttonLabel: 'Deploy PLA Plateau Layered (HQ-9B + HQ-16B + VHF EWR)',
    toastLabel: 'HQ-9B + HQ-16B + VHF EWR',
    sites: [
      { presetId: 'hq9b', labelPrefix: 'HQ-9B', offsetDistM: 12_000, bearingOffsetDeg: 180 },
      { presetId: 'hq16b', labelPrefix: 'HQ-16B', offsetDistM: 5_000, bearingOffsetDeg: 20 },
      { presetId: 'ewr_vhf', labelPrefix: 'VHF EWR', offsetDistM: 18_000, bearingOffsetDeg: -40 },
    ],
  },

  // ── NATO / Allied ──────────────────────────────────────────────────────────
  nato_layered_shield: {
    id: 'nato_layered_shield',
    faction: 'nato',
    shortLabel: 'NATO Shield (PAC3+SAMP/T+NAS)',
    buttonLabel: 'Deploy NATO Layered Shield (Patriot PAC-3 + SAMP/T NG + NASAMS-3)',
    toastLabel: 'Patriot PAC-3 + SAMP/T NG + NASAMS-3',
    sites: [
      {
        presetId: 'patriot_pac3',
        labelPrefix: 'Patriot PAC-3',
        offsetDistM: 12_000,
        bearingOffsetDeg: 180,
        orientToThreat: true,
      },
      { presetId: 'sampt_ng', labelPrefix: 'SAMP/T NG', offsetDistM: 9_000, bearingOffsetDeg: 35 },
      { presetId: 'nasams3', labelPrefix: 'NASAMS-3', offsetDistM: 4_500, bearingOffsetDeg: -25 },
    ],
  },
  nato_point_defense: {
    id: 'nato_point_defense',
    faction: 'nato',
    shortLabel: 'NATO Airbase (PAC3+NASAMS+EWR)',
    buttonLabel: 'Deploy NATO Airbase Shield (Patriot PAC-3 + NASAMS-3 + VHF EWR)',
    toastLabel: 'Patriot PAC-3 + NASAMS-3 + VHF EWR',
    sites: [
      {
        presetId: 'patriot_pac3',
        labelPrefix: 'Patriot PAC-3',
        offsetDistM: 10_000,
        bearingOffsetDeg: 180,
        orientToThreat: true,
      },
      { presetId: 'nasams3', labelPrefix: 'NASAMS-3', offsetDistM: 4_500, bearingOffsetDeg: 20 },
      { presetId: 'ewr_vhf', labelPrefix: 'VHF EWR', offsetDistM: 16_000, bearingOffsetDeg: -35 },
    ],
  },

  // ── Russia ─────────────────────────────────────────────────────────────────
  russia_coastal_iads: {
    id: 'russia_coastal_iads',
    faction: 'russia',
    shortLabel: 'Russian IADS (S400+Pantsir+EWR)',
    buttonLabel: 'Deploy Russian Coastal IADS (S-400 + Pantsir-S1 + VHF EWR)',
    toastLabel: 'S-400 + Pantsir-S1 + VHF EWR',
    sites: [
      { presetId: 's400', labelPrefix: 'S-400', offsetDistM: 12_000, bearingOffsetDeg: 180 },
      { presetId: 'pantsir_shorad', labelPrefix: 'Pantsir-S1', offsetDistM: 3_500, bearingOffsetDeg: 15 },
      { presetId: 'ewr_vhf', labelPrefix: 'VHF EWR', offsetDistM: 16_000, bearingOffsetDeg: -35 },
    ],
  },
};

export const FACTION_DEFENSE_TEMPLATES: Readonly<
  Record<OperatorFaction, readonly DefenseTemplateId[]>
> = {
  india: ['standard_2_tier', 'indigenous_3_tier'],
  pakistan: ['pak_3_tier', 'pak_airbase_shield'],
  china: ['pla_western_iads', 'pla_plateau_layered'],
  nato: ['nato_layered_shield', 'nato_point_defense'],
  russia: ['russia_coastal_iads'],
};

export function getDefenseTemplatesForFaction(
  faction: OperatorFaction,
): readonly DefenseTemplateSpec[] {
  return FACTION_DEFENSE_TEMPLATES[faction].map((id) => DEFENSE_TEMPLATES[id]);
}

export function getDefaultDefenseTemplateForFaction(
  faction: OperatorFaction,
): DefenseTemplateId {
  return FACTION_DEFENSE_TEMPLATES[faction][0]!;
}
