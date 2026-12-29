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
  india_bmd_2tier: {
    id: 'india_bmd_2tier',
    faction: 'india',
    shortLabel: '2-Tier BMD (AD2+AD1+S400)',
    buttonLabel: 'Deploy 2-Tier BMD Shield (Swordfish + AD-2 + AD-1 + S-400)',
    toastLabel: 'Swordfish LRTR + AD-2 + AD-1 + S-400',
    sites: [
      { presetId: 'swordfish_lrtr', labelPrefix: 'Swordfish LRTR', offsetDistM: 28_000, bearingOffsetDeg: 180 },
      { presetId: 'bmd_ad2', labelPrefix: 'AD-2 Exo-BMD', offsetDistM: 18_000, bearingOffsetDeg: 35 },
      { presetId: 'bmd_ad1', labelPrefix: 'AD-1 Endo-BMD', offsetDistM: 12_000, bearingOffsetDeg: -35 },
      { presetId: 's400', labelPrefix: 'S-400 Terminal', offsetDistM: 8_000, bearingOffsetDeg: 0 },
    ],
  },
  india_full_spectrum: {
    id: 'india_full_spectrum',
    faction: 'india',
    shortLabel: 'Full-Spectrum National IADS',
    buttonLabel: 'Deploy Full-Spectrum Indian IADS (S-400 + Barak-8 + SPYDER + SAMAR + C-UAS + C2)',
    toastLabel: 'S-400 + Barak-8 + SPYDER-MR + SAMAR + C-UAS + EWR + IACCS C2',
    sites: [
      { presetId: 's400', labelPrefix: 'S-400', offsetDistM: 16_000, bearingOffsetDeg: 180 },
      { presetId: 'barak_8', labelPrefix: 'Barak-8', offsetDistM: 10_500, bearingOffsetDeg: 45 },
      { presetId: 'spyder_mr', labelPrefix: 'SPYDER-MR', offsetDistM: 7_000, bearingOffsetDeg: -45 },
      { presetId: 'samar_shorad', labelPrefix: 'SAMAR', offsetDistM: 3_000, bearingOffsetDeg: 0 },
      { presetId: 'cuas_ew_dome', labelPrefix: 'DRDO C-UAS', offsetDistM: 1_500, bearingOffsetDeg: 90 },
      { presetId: 'ewr_vhf', labelPrefix: 'VHF EWR', offsetDistM: 20_000, bearingOffsetDeg: -135 },
      { presetId: 'iaccs_c2', labelPrefix: 'IACCS C2', offsetDistM: 12_000, bearingOffsetDeg: 135 },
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
  pak_full_spectrum: {
    id: 'pak_full_spectrum',
    faction: 'pakistan',
    shortLabel: 'Full-Spectrum Pak IADS',
    buttonLabel: 'Deploy Full-Spectrum Pak IADS (HQ-9BE + HQ-16FE + Spada + HQ-17AE + C-UAS + C2)',
    toastLabel: 'HQ-9BE + HQ-9/P + HQ-16FE + Spada 2000 + HQ-17AE + C-UAS + C2',
    sites: [
      { presetId: 'hq9be', labelPrefix: 'HQ-9BE', offsetDistM: 16_000, bearingOffsetDeg: 180 },
      { presetId: 'hq9p', labelPrefix: 'HQ-9/P', offsetDistM: 11_000, bearingOffsetDeg: 45 },
      { presetId: 'hq16fe', labelPrefix: 'HQ-16FE', offsetDistM: 8_500, bearingOffsetDeg: -45 },
      { presetId: 'spada_2000', labelPrefix: 'Spada 2000', offsetDistM: 4_000, bearingOffsetDeg: 15 },
      { presetId: 'hq17a', labelPrefix: 'HQ-17AE', offsetDistM: 2_800, bearingOffsetDeg: -25 },
      { presetId: 'cuas_ew_dome', labelPrefix: 'C-UAS/EW', offsetDistM: 1_400, bearingOffsetDeg: 95 },
      { presetId: 'iaccs_c2', labelPrefix: 'PAF ADGES C2', offsetDistM: 13_000, bearingOffsetDeg: 145 },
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
  pla_bmd_shield: {
    id: 'pla_bmd_shield',
    faction: 'china',
    shortLabel: 'PLA BMD (HQ19+HQ9B+EWR)',
    buttonLabel: 'Deploy PLA BMD Shield (HQ-19 + HQ-9B + VHF EWR)',
    toastLabel: 'HQ-19 + HQ-9B + VHF EWR',
    sites: [
      { presetId: 'hq19', labelPrefix: 'HQ-19 Exo-BMD', offsetDistM: 18_000, bearingOffsetDeg: 180 },
      { presetId: 'hq9b', labelPrefix: 'HQ-9B Terminal', offsetDistM: 10_000, bearingOffsetDeg: 30 },
      { presetId: 'ewr_vhf', labelPrefix: 'VHF EWR', offsetDistM: 22_000, bearingOffsetDeg: -35 },
    ],
  },
  pla_full_spectrum: {
    id: 'pla_full_spectrum',
    faction: 'china',
    shortLabel: 'Full-Spectrum WTC IADS',
    buttonLabel: 'Deploy Full-Spectrum PLA WTC IADS (S-400 + HQ-9B + HQ-22 + HQ-17A + C-UAS + C2)',
    toastLabel: 'S-400 + HQ-9B + HQ-22 + HQ-16B + HQ-17A + C-UAS + JY-27A + WTC C2',
    sites: [
      { presetId: 's400', labelPrefix: 'S-400', offsetDistM: 17_000, bearingOffsetDeg: 180 },
      { presetId: 'hq9b', labelPrefix: 'HQ-9B', offsetDistM: 11_000, bearingOffsetDeg: 45 },
      { presetId: 'hq22', labelPrefix: 'HQ-22', offsetDistM: 8_500, bearingOffsetDeg: -45 },
      { presetId: 'hq17a', labelPrefix: 'HQ-17A', offsetDistM: 3_000, bearingOffsetDeg: 15 },
      { presetId: 'cuas_ew_dome', labelPrefix: 'PLA C-UAS', offsetDistM: 1_400, bearingOffsetDeg: -30 },
      { presetId: 'ewr_vhf', labelPrefix: 'JY-27A VHF', offsetDistM: 21_000, bearingOffsetDeg: -140 },
      { presetId: 'iaccs_c2', labelPrefix: 'WTC Joint C2', offsetDistM: 12_500, bearingOffsetDeg: 140 },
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
  nato_bmd_shield: {
    id: 'nato_bmd_shield',
    faction: 'nato',
    shortLabel: 'NATO BMD (TPY2+THAAD+PAC3)',
    buttonLabel: 'Deploy NATO BMD Shield (AN/TPY-2 + THAAD + Patriot PAC-3)',
    toastLabel: 'AN/TPY-2 + THAAD + Patriot PAC-3',
    sites: [
      { presetId: 'an_tpy2', labelPrefix: 'AN/TPY-2', offsetDistM: 25_000, bearingOffsetDeg: 180 },
      { presetId: 'thaad', labelPrefix: 'THAAD', offsetDistM: 16_000, bearingOffsetDeg: 30 },
      {
        presetId: 'patriot_pac3',
        labelPrefix: 'Patriot PAC-3',
        offsetDistM: 8_000,
        bearingOffsetDeg: -25,
        orientToThreat: true,
      },
    ],
  },
  nato_full_spectrum: {
    id: 'nato_full_spectrum',
    faction: 'nato',
    shortLabel: 'Full-Spectrum NATO IAMD',
    buttonLabel: 'Deploy Full-Spectrum NATO IAMD (Patriot + SAMP/T + NASAMS + C-UAS + EWR + C2)',
    toastLabel: 'Patriot PAC-3 + SAMP/T NG + NASAMS-3 + C-UAS + EWR + NATO C2',
    sites: [
      {
        presetId: 'patriot_pac3',
        labelPrefix: 'Patriot PAC-3',
        offsetDistM: 12_000,
        bearingOffsetDeg: 180,
        orientToThreat: true,
      },
      { presetId: 'sampt_ng', labelPrefix: 'SAMP/T NG', offsetDistM: 9_000, bearingOffsetDeg: 40 },
      { presetId: 'nasams3', labelPrefix: 'NASAMS-3', offsetDistM: 4_500, bearingOffsetDeg: -35 },
      { presetId: 'cuas_ew_dome', labelPrefix: 'C-UAS/EW', offsetDistM: 1_500, bearingOffsetDeg: 90 },
      { presetId: 'ewr_vhf', labelPrefix: 'VHF EWR', offsetDistM: 18_000, bearingOffsetDeg: -135 },
      { presetId: 'iaccs_c2', labelPrefix: 'NATO C2', offsetDistM: 12_000, bearingOffsetDeg: 135 },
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
  russia_bmd_shield: {
    id: 'russia_bmd_shield',
    faction: 'russia',
    shortLabel: 'Russian BMD (S500+S400+EWR)',
    buttonLabel: 'Deploy Russian BMD Shield (S-500 + S-400 + VHF EWR)',
    toastLabel: 'S-500 + S-400 + VHF EWR',
    sites: [
      { presetId: 's500_bmd', labelPrefix: 'S-500 BMD', offsetDistM: 18_000, bearingOffsetDeg: 180 },
      { presetId: 's400', labelPrefix: 'S-400 Terminal', offsetDistM: 10_000, bearingOffsetDeg: 30 },
      { presetId: 'ewr_vhf', labelPrefix: 'VHF EWR', offsetDistM: 22_000, bearingOffsetDeg: -35 },
    ],
  },
  russia_full_spectrum: {
    id: 'russia_full_spectrum',
    faction: 'russia',
    shortLabel: 'Full-Spectrum Russian IADS',
    buttonLabel: 'Deploy Full-Spectrum Russian IADS (S-400 + Pantsir + C-UAS + Nebo-M + C2)',
    toastLabel: 'S-400 + Pantsir-S1 + C-UAS/EW + Nebo-M VHF + IADS C2',
    sites: [
      { presetId: 's400', labelPrefix: 'S-400', offsetDistM: 14_000, bearingOffsetDeg: 180 },
      { presetId: 'pantsir_shorad', labelPrefix: 'Pantsir-S1', offsetDistM: 4_000, bearingOffsetDeg: 25 },
      { presetId: 'cuas_ew_dome', labelPrefix: 'EW C-UAS', offsetDistM: 1_500, bearingOffsetDeg: -45 },
      { presetId: 'ewr_vhf', labelPrefix: 'Nebo-M VHF', offsetDistM: 18_000, bearingOffsetDeg: -135 },
      { presetId: 'iaccs_c2', labelPrefix: 'IADS C2', offsetDistM: 12_000, bearingOffsetDeg: 135 },
    ],
  },
};

export const FACTION_DEFENSE_TEMPLATES: Readonly<
  Record<OperatorFaction, readonly DefenseTemplateId[]>
> = {
  india: ['standard_2_tier', 'indigenous_3_tier', 'india_bmd_2tier', 'india_full_spectrum'],
  pakistan: ['pak_3_tier', 'pak_airbase_shield', 'pak_full_spectrum'],
  china: ['pla_western_iads', 'pla_plateau_layered', 'pla_bmd_shield', 'pla_full_spectrum'],
  nato: ['nato_layered_shield', 'nato_point_defense', 'nato_bmd_shield', 'nato_full_spectrum'],
  russia: ['russia_coastal_iads', 'russia_bmd_shield', 'russia_full_spectrum'],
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
