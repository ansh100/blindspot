import type {
  GeoPoint,
  HotspotId,
  HotspotPreset,
  RadarPresetId,
  RadarSite,
  TheaterRegion,
} from '../types';
import { createRadarFromPreset, S400_40V6M_MOUNT_M } from './radarPresets';

export const THEATER_REGION_ORDER: readonly TheaterRegion[] = [
  'india_defense',
  'india_vs_pakistan',
  'india_vs_china',
  'global',
];

export const THEATER_REGION_LABELS: Readonly<Record<TheaterRegion, string>> = {
  india_defense: 'Defending India',
  india_vs_pakistan: 'India Striking Pakistan',
  india_vs_china: 'India Striking China / Tibet',
  global: 'Global Theaters',
};

function hotspotRadar(
  presetId: RadarPresetId,
  position: GeoPoint,
  overrides: Partial<Omit<RadarSite, 'id' | 'presetId' | 'position'>>,
): Omit<RadarSite, 'id'> {
  const { id: _ignored, ...rest } = createRadarFromPreset(
    presetId,
    position,
    'hotspot-tpl',
    overrides,
  );
  void _ignored;
  return rest;
}

export const HOTSPOTS: readonly HotspotPreset[] = [
  // ── Defending India (5) ────────────────────────────────────────────────────
  {
    id: 'ladakh',
    name: 'Ladakh / Himalayas (Leh AFS)',
    shortName: 'Ladakh (Leh)',
    regionTag: 'INDIAN IADS · HIGH ALTITUDE',
    region: 'india_defense',
    defenderFaction: 'india',
    defaultDefendedTargetId: 'leh_afs',
    description:
      'Extreme ridge shadowing across the Indus valley and Pangong corridor illustrates how terrain breaks long-range SAM horizons.',
    camera: {
      center: [78.35, 34.02],
      zoom: 7.4,
    },
    defaultTarget: {
      altitudeMeters: 120,
      altitudeReference: 'agl',
      rcsM2: 0.1,
      rcsPresetId: 'cruise_missile',
    },
    defaultThreatId: 'cruise_missile',
    radars: [
      hotspotRadar('s400', { lat: 34.135, lng: 77.545 }, {
        label: 'S-400 Leh Sector',
        sectorAzimuthDeg: 90,
      }),
      hotspotRadar('akash_ng', { lat: 33.62, lng: 78.66 }, {
        label: 'Akash-NG Chushul',
        sectorAzimuthDeg: 90,
      }),
      hotspotRadar('ewr_vhf', { lat: 34.28, lng: 77.95 }, {
        label: 'VHF EWR Khardung',
        enabled: false,
      }),
    ],
    sampleWaypoints: [
      { lat: 34.48, lng: 79.35 },
      { lat: 33.96, lng: 78.82 },
      { lat: 33.82, lng: 78.22 },
      { lat: 34.12, lng: 77.62 },
    ],
  },
  {
    id: 'arunachal',
    name: 'Arunachal / Chabua AFS',
    shortName: 'Arunachal (Chabua)',
    regionTag: 'INDIAN IADS · EASTERN LAC',
    region: 'india_defense',
    defenderFaction: 'india',
    defaultDefendedTargetId: 'chabua_afs',
    description:
      'Upper Assam 3-tier indigenous IADS (Kusha-M2 + Barak-8 + QRSAM + VHF EWR) defending Chabua AFS against trans-Himalayan strikes.',
    camera: {
      center: [94.85, 28.2],
      zoom: 7.1,
    },
    defaultTarget: {
      altitudeMeters: 120,
      altitudeReference: 'agl',
      rcsM2: 0.12,
      rcsPresetId: 'cruise_missile',
    },
    defaultThreatId: 'supersonic_cruise',
    radars: [
      hotspotRadar('kusha_m2', { lat: 27.34, lng: 95.18 }, {
        label: 'Kusha-M2 Chabua',
      }),
      hotspotRadar('barak_8', { lat: 27.51, lng: 95.16 }, {
        label: 'Barak-8 Chabua',
      }),
      hotspotRadar('qrsam', { lat: 27.49, lng: 95.09 }, {
        label: 'QRSAM Chabua',
      }),
      hotspotRadar('ewr_vhf', { lat: 27.62, lng: 94.88 }, {
        label: 'VHF EWR Dibrugarh',
      }),
    ],
    sampleWaypoints: [
      { lat: 29.3033, lng: 94.3353 },
      { lat: 28.38, lng: 94.73 },
      { lat: 27.4573, lng: 95.1175 },
    ],
  },
  {
    id: 'western_sector',
    name: 'Western Sector (Ambala AFS)',
    shortName: 'Western (Ambala)',
    regionTag: 'INDIAN IADS · PUNJAB PLAINS',
    region: 'india_defense',
    defenderFaction: 'india',
    defaultDefendedTargetId: 'ambala_afs',
    description:
      'Open Punjab plains radar horizons pit layered S-400 + Akash-NG + QRSAM batteries against low-altitude western corridor raids.',
    camera: {
      center: [75.3, 30.8],
      zoom: 6.9,
    },
    defaultTarget: {
      altitudeMeters: 120,
      altitudeReference: 'agl',
      rcsM2: 0.1,
      rcsPresetId: 'cruise_missile',
    },
    defaultThreatId: 'cruise_missile',
    radars: [
      hotspotRadar('s400', { lat: 30.35, lng: 76.92 }, {
        label: 'S-400 Ambala',
      }),
      hotspotRadar('akash_ng', { lat: 30.42, lng: 76.76 }, {
        label: 'Akash-NG Ambala',
      }),
      hotspotRadar('qrsam', { lat: 30.36, lng: 76.78 }, {
        label: 'QRSAM Point Guard',
      }),
    ],
    sampleWaypoints: [
      { lat: 31.32, lng: 74.55 },
      { lat: 30.84, lng: 75.68 },
      { lat: 30.3681, lng: 76.8167 },
    ],
  },
  {
    id: 'karwar_coast',
    name: 'Arabian Sea (INS Kadamba Karwar)',
    shortName: 'Karwar Coast',
    regionTag: 'INDIAN IADS · MARITIME DUCTING',
    region: 'india_defense',
    defenderFaction: 'india',
    defaultDefendedTargetId: 'ins_kadamba_karwar',
    defaultAtmosphere: 'maritime_ducting',
    description:
      'Maritime evaporation ducting (k = 2.0) extends coastal Barak-8 and Kusha-M1 horizons against sea-skimming strikes over the Arabian Sea.',
    camera: {
      center: [73.45, 14.95],
      zoom: 7.2,
    },
    defaultTarget: {
      altitudeMeters: 50,
      altitudeReference: 'msl',
      rcsM2: 0.1,
      rcsPresetId: 'cruise_missile',
    },
    defaultThreatId: 'cruise_missile',
    radars: [
      hotspotRadar('kusha_m1', { lat: 14.74, lng: 74.24 }, {
        label: 'Kusha-M1 Karwar Ridge',
      }),
      hotspotRadar('barak_8', { lat: 14.78, lng: 74.14 }, {
        label: 'Barak-8 Kadamba',
      }),
      hotspotRadar('ewr_vhf', { lat: 14.88, lng: 74.19 }, {
        label: 'VHF EWR Coastal',
      }),
    ],
    sampleWaypoints: [
      { lat: 15.62, lng: 72.18 },
      { lat: 15.19, lng: 73.15 },
      { lat: 14.7642, lng: 74.1284 },
    ],
  },
  {
    id: 'delhi_ncr',
    name: 'Delhi NCR (HQ Western Air Command)',
    shortName: 'Delhi NCR',
    regionTag: 'INDIAN IADS · CAPITAL SHIELD',
    region: 'india_defense',
    defenderFaction: 'india',
    defaultDefendedTargetId: 'hq_wac_delhi',
    description:
      'Multi-tier capital air-defense ring protecting HQ WAC Delhi with S-400, Kusha-M2, and Akash-NG across a 30 km standoff Keep-Out zone.',
    camera: {
      center: [76.45, 29.0],
      zoom: 7.0,
    },
    defaultTarget: {
      altitudeMeters: 150,
      altitudeReference: 'agl',
      rcsM2: 0.1,
      rcsPresetId: 'cruise_missile',
    },
    defaultThreatId: 'supersonic_cruise',
    radars: [
      hotspotRadar('s400', { lat: 28.56, lng: 77.26 }, {
        label: 'S-400 NCR Ring',
      }),
      hotspotRadar('kusha_m2', { lat: 28.68, lng: 77.05 }, {
        label: 'Kusha-M2 Delhi',
      }),
      hotspotRadar('akash_ng', { lat: 28.52, lng: 77.08 }, {
        label: 'Akash-NG Palam',
      }),
    ],
    sampleWaypoints: [
      { lat: 29.85, lng: 75.05 },
      { lat: 29.21, lng: 76.1 },
      { lat: 28.5798, lng: 77.1514 },
    ],
  },

  // ── India Striking Pakistan (1) ────────────────────────────────────────────
  {
    id: 'strike_sargodha',
    name: 'India → PAF Sargodha (Mushaf)',
    shortName: 'Strike: Sargodha',
    regionTag: 'PAKISTAN IADS · OFFENSIVE STRIKE',
    region: 'india_vs_pakistan',
    defenderFaction: 'pakistan',
    defaultDefendedTargetId: 'paf_mushaf_sargodha',
    description:
      'Reversed offensive strike from Adampur/Ambala AFS against PAF Mushaf Sargodha defended by faction-locked Pakistani HQ-9BE, HQ-9/P, LY-80, and FM-90.',
    camera: {
      center: [73.9, 31.85],
      zoom: 6.9,
    },
    defaultTarget: {
      altitudeMeters: 120,
      altitudeReference: 'agl',
      rcsM2: 0.12,
      rcsPresetId: 'cruise_missile',
    },
    defaultThreatId: 'supersonic_cruise',
    radars: [
      hotspotRadar('hq9be', { lat: 32.02, lng: 72.52 }, {
        label: 'HQ-9BE Sargodha',
      }),
      hotspotRadar('hq9p', { lat: 32.11, lng: 72.73 }, {
        label: 'HQ-9/P Kirana',
      }),
      hotspotRadar('ly80', { lat: 32.01, lng: 72.72 }, {
        label: 'LY-80 Mushaf',
      }),
      hotspotRadar('fm90', { lat: 32.06, lng: 72.68 }, {
        label: 'FM-90 Point Guard',
      }),
    ],
    sampleWaypoints: [
      { lat: 31.4338, lng: 75.7588 },
      { lat: 31.74, lng: 74.21 },
      { lat: 32.0486, lng: 72.6653 },
    ],
  },

  // ── India Striking China / Tibet (1) ───────────────────────────────────────
  {
    id: 'strike_lhasa',
    name: 'India → PLAAF Lhasa Gonggar',
    shortName: 'Strike: Lhasa',
    regionTag: 'PLA IADS · TIBETAN PLATEAU',
    region: 'india_vs_china',
    defenderFaction: 'china',
    defaultDefendedTargetId: 'plaaf_lhasa_gonggar',
    description:
      'Trans-Himalayan Indian offensive corridor from Tezpur/Hasimara AFS against PLAAF Lhasa Gonggar protected by PLA HQ-9B, HQ-22, and HQ-16B.',
    camera: {
      center: [91.45, 28.35],
      zoom: 6.7,
    },
    defaultTarget: {
      altitudeMeters: 150,
      altitudeReference: 'agl',
      rcsM2: 0.12,
      rcsPresetId: 'cruise_missile',
    },
    defaultThreatId: 'supersonic_cruise',
    radars: [
      hotspotRadar('hq9b', { lat: 29.33, lng: 90.78 }, {
        label: 'HQ-9B Gonggar',
      }),
      hotspotRadar('hq22', { lat: 29.26, lng: 91.02 }, {
        label: 'HQ-22 Yarlung',
      }),
      hotspotRadar('hq16b', { lat: 29.31, lng: 90.95 }, {
        label: 'HQ-16B Airfield',
      }),
    ],
    sampleWaypoints: [
      { lat: 27.38, lng: 92.18 },
      { lat: 28.34, lng: 91.55 },
      { lat: 29.298, lng: 90.912 },
    ],
  },

  // ── Global Theaters (4) ────────────────────────────────────────────────────
  {
    id: 'taiwan_strait',
    name: 'Taiwan Strait (Taipei / Hsinchu)',
    shortName: 'Taiwan Strait',
    regionTag: 'NATO IADS · MARITIME / MOUNTAIN',
    region: 'global',
    defenderFaction: 'nato',
    defaultDefendedTargetId: 'hsinchu_ab',
    description:
      'Patriot PAC-3, NASAMS-3, and East Orbit AWACS defend western Taiwan against cross-strait strikes from Fujian airbases.',
    camera: {
      center: [120.2, 24.75],
      zoom: 7.0,
    },
    defaultTarget: {
      altitudeMeters: 100,
      altitudeReference: 'msl',
      rcsM2: 0.1,
      rcsPresetId: 'cruise_missile',
    },
    defaultThreatId: 'cruise_missile',
    radars: [
      hotspotRadar('patriot_pac3', { lat: 24.85, lng: 121.04 }, {
        label: 'Patriot Hsinchu',
        sectorEnabled: true,
        sectorWidthDeg: 120,
        sectorAzimuthDeg: 290,
      }),
      hotspotRadar('nasams3', { lat: 24.80, lng: 120.98 }, {
        label: 'NASAMS-3 Coast',
      }),
      hotspotRadar('awacs', { lat: 24.12, lng: 122.05 }, {
        label: 'AWACS East Orbit',
        mountHeightMeters: 9000,
        mountReference: 'msl',
      }),
    ],
    sampleWaypoints: [
      { lat: 25.572, lng: 119.461 },
      { lat: 25.19, lng: 120.20 },
      { lat: 24.8181, lng: 120.9394 },
    ],
  },
  {
    id: 'eastern_europe',
    name: 'Eastern Europe (Kyiv Metro)',
    shortName: 'Eastern Europe',
    regionTag: 'NATO IADS · LAYERED SHIELD',
    region: 'global',
    defenderFaction: 'nato',
    defaultDefendedTargetId: 'kyiv_metro',
    description:
      'Dense Western-supplied IADS (Patriot PAC-3 + SAMP/T NG + NASAMS-3 + VHF EWR) defending Kyiv against multi-payload cruise missile raids.',
    camera: {
      center: [31.55, 50.85],
      zoom: 6.7,
    },
    defaultTarget: {
      altitudeMeters: 100,
      altitudeReference: 'agl',
      rcsM2: 0.1,
      rcsPresetId: 'cruise_missile',
    },
    defaultThreatId: 'cruise_missile',
    radars: [
      hotspotRadar('patriot_pac3', { lat: 50.42, lng: 30.38 }, {
        label: 'Patriot PAC-3 Kyiv',
        sectorEnabled: true,
        sectorWidthDeg: 120,
        sectorAzimuthDeg: 45,
      }),
      hotspotRadar('sampt_ng', { lat: 50.52, lng: 30.62 }, {
        label: 'SAMP/T NG Dnieper',
      }),
      hotspotRadar('nasams3', { lat: 50.44, lng: 30.58 }, {
        label: 'NASAMS-3 Metro',
      }),
      hotspotRadar('ewr_vhf', { lat: 50.34, lng: 30.48 }, {
        label: 'VHF EWR North Watch',
      }),
    ],
    sampleWaypoints: [
      { lat: 52.12, lng: 32.85 },
      { lat: 51.28, lng: 31.68 },
      { lat: 50.4501, lng: 30.5234 },
    ],
  },
  {
    id: 'black_sea',
    name: 'Black Sea (Sevastopol Naval)',
    shortName: 'Black Sea',
    regionTag: 'RUSSIAN IADS · COASTAL HORIZON',
    region: 'global',
    defenderFaction: 'russia',
    defaultDefendedTargetId: 'sevastopol_naval',
    description:
      'Coastal cliffs and flat maritime approaches highlight sea-skimming horizon limits against S-400, Pantsir-S1, and coastal VHF EWR.',
    camera: {
      center: [32.6, 44.8],
      zoom: 6.6,
    },
    defaultTarget: {
      altitudeMeters: 50,
      altitudeReference: 'msl',
      rcsM2: 0.1,
      rcsPresetId: 'cruise_missile',
    },
    defaultThreatId: 'cruise_missile',
    radars: [
      hotspotRadar('s400', { lat: 44.58, lng: 33.48 }, {
        label: 'S-400 Sevastopol Coast',
        mountHeightMeters: S400_40V6M_MOUNT_M,
        mastExtended40V6M: true,
        sectorAzimuthDeg: 295,
      }),
      hotspotRadar('pantsir_shorad', { lat: 44.63, lng: 33.54 }, {
        label: 'Pantsir-S1 Harbor',
      }),
      hotspotRadar('ewr_vhf', { lat: 44.72, lng: 33.62 }, {
        label: 'VHF EWR Crimea',
      }),
    ],
    sampleWaypoints: [
      { lat: 46.12, lng: 31.15 },
      { lat: 45.36, lng: 32.34 },
      { lat: 44.6167, lng: 33.5254 },
    ],
  },
  {
    id: 'persian_gulf',
    name: 'Persian Gulf (Al Udeid Qatar)',
    shortName: 'Persian Gulf',
    regionTag: 'NATO IADS · MARITIME GULF',
    region: 'global',
    defenderFaction: 'nato',
    defaultDefendedTargetId: 'al_udeid_qatar',
    defaultAtmosphere: 'maritime_ducting',
    description:
      'Low-lying Persian Gulf waters under maritime evaporation ducting pit Al Udeid Patriot PAC-3 and NASAMS-3 against sea-skimming drone/cruise corridors.',
    camera: {
      center: [51.9, 26.2],
      zoom: 6.7,
    },
    defaultTarget: {
      altitudeMeters: 120,
      altitudeReference: 'agl',
      rcsM2: 0.05,
      rcsPresetId: 'owa_drone',
    },
    defaultThreatId: 'owa_drone',
    radars: [
      hotspotRadar('patriot_pac3', { lat: 25.10, lng: 51.25 }, {
        label: 'Patriot Al Udeid',
        sectorEnabled: true,
        sectorWidthDeg: 120,
        sectorAzimuthDeg: 350,
      }),
      hotspotRadar('nasams3', { lat: 25.15, lng: 51.34 }, {
        label: 'NASAMS-3 Airfield',
      }),
      hotspotRadar('awacs', { lat: 25.45, lng: 50.45 }, {
        label: 'AWACS Gulf Orbit',
        enabled: false,
        mountHeightMeters: 9000,
        mountReference: 'msl',
      }),
    ],
    sampleWaypoints: [
      { lat: 27.32, lng: 51.05 },
      { lat: 26.22, lng: 51.18 },
      { lat: 25.1173, lng: 51.3150 },
    ],
  },
];

export const DEFAULT_HOTSPOT: HotspotPreset = HOTSPOTS[0]!;

export const HOTSPOT_MAP: Readonly<Record<HotspotId, HotspotPreset>> = {
  ladakh: HOTSPOTS[0]!,
  arunachal: HOTSPOTS[1]!,
  western_sector: HOTSPOTS[2]!,
  karwar_coast: HOTSPOTS[3]!,
  delhi_ncr: HOTSPOTS[4]!,
  strike_sargodha: HOTSPOTS[5]!,
  strike_lhasa: HOTSPOTS[6]!,
  taiwan_strait: HOTSPOTS[7]!,
  eastern_europe: HOTSPOTS[8]!,
  black_sea: HOTSPOTS[9]!,
  persian_gulf: HOTSPOTS[10]!,
};

export function isHotspotId(value: string): value is HotspotId {
  return value in HOTSPOT_MAP;
}
