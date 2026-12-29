import { destinationPoint } from '../physics/radarMath';
import type {
  GeoPoint,
  HotspotId,
  OperatorFaction,
  RadarPresetId,
  RadarSite,
  StrategicTier,
} from '../types';
import { createRadarFromPreset } from './radarPresets';
import { DEFENDED_TARGET_MAP } from './targetCatalog';

export type StrategicFaction = 'india' | 'pakistan' | 'china';

export interface StrategicDeploymentSite {
  readonly id: string;
  readonly name: string;
  readonly sectorLabel: string;
  readonly faction: StrategicFaction;
  readonly tier: StrategicTier;
  readonly presetId: RadarPresetId;
  readonly position: GeoPoint;
  readonly envelopeRangeKm: number;
  readonly linkedTargetId: string;
  readonly linkedHotspotId: HotspotId;
  readonly hubSystemsSummary: readonly string[];
  readonly estimatedInventoryNote: string;
}

export interface StrategicCountrySummary {
  readonly faction: StrategicFaction;
  readonly title: string;
  readonly colorHex: string;
  readonly c2ArchitectureNote: string;
  readonly tierCounts: Readonly<Record<StrategicTier, number>>;
  readonly highlights: readonly string[];
}

export const STRATEGIC_CAMERA_DEFAULT = {
  center: { lat: 29.2, lng: 79.5 } as GeoPoint,
  zoom: 4.35,
  pitch: 0,
  bearing: 0,
  is3D: false,
} as const;

export const STRATEGIC_FACTION_COLORS: Readonly<Record<StrategicFaction, string>> = {
  india: '#38bdf8',
  pakistan: '#34d399',
  china: '#f59e0b',
};

export const STRATEGIC_TIER_LABELS: Readonly<Record<StrategicTier, string>> = {
  strategic_bmd: 'LR / BMD',
  medium_sam: 'MR-SAM',
  shorad_cuas: 'SHORAD & C-UAS',
  sensor_c2: 'AWACS / EWR / C2',
};

export const STRATEGIC_OSINT_DISCLAIMER =
  'Public / OSINT Regional Estimates (Approximate Sectors — No Classified Coordinates · 2026 Fielded Systems)';

/**
 * Curated 2026 South Asia Strategic IADS Order of Battle (40 fielded sites: 16 India,
 * 12 Pakistan, 12 China Western Theater Command). Developmental programs (e.g. Project Kusha)
 * remain available in the tactical preset picker and are intentionally excluded from the
 * 2026 fielded strategic overview map.
 */
export const STRATEGIC_SITES: readonly StrategicDeploymentSite[] = [
  // ── INDIA (16 sites: 5 LR/BMD, 5 MR-SAM, 3 SHORAD & C-UAS, 3 AWACS/EWR/C2) ─
  {
    id: 'ind-s400-adampur',
    name: 'S-400 Regiment #1 (Punjab Sector)',
    sectorLabel: 'Adampur / Western Punjab',
    faction: 'india',
    tier: 'strategic_bmd',
    presetId: 's400',
    position: { lat: 31.43, lng: 75.76 },
    envelopeRangeKm: 250,
    linkedTargetId: 'adampur_afs',
    linkedHotspotId: 'western_sector',
    hubSystemsSummary: ['S-400 Triumf', 'Barak-8 MRSAM', 'Akash', 'SAMAR', 'DRDO C-UAS Dome', 'IACCS C2'],
    estimatedInventoryNote:
      'OSINT estimate: First operational Indian S-400 squadron covering the Punjab plains, Jammu corridor, and central PAF launch vectors.',
  },
  {
    id: 'ind-s400-jodhpur',
    name: 'S-400 Regiment #2 (Rajasthan Sector)',
    sectorLabel: 'Jodhpur / Thar Corridor',
    faction: 'india',
    tier: 'strategic_bmd',
    presetId: 's400',
    position: { lat: 26.25, lng: 73.05 },
    envelopeRangeKm: 250,
    linkedTargetId: 'jodhpur_afs',
    linkedHotspotId: 'western_sector',
    hubSystemsSummary: ['S-400 Triumf', 'Barak-8 MRSAM', 'SPYDER-MR', 'SAMAR', 'DRDO C-UAS Dome', 'IACCS C2'],
    estimatedInventoryNote:
      'OSINT estimate: Western desert S-400 battery providing long-range coverage across the Thar Desert and southern Punjab/Sindh approaches.',
  },
  {
    id: 'ind-s400-ambala',
    name: 'S-400 Regiment #3 (Western-NCR Depth)',
    sectorLabel: 'Ambala / Western Depth',
    faction: 'india',
    tier: 'strategic_bmd',
    presetId: 's400',
    position: { lat: 30.37, lng: 76.82 },
    envelopeRangeKm: 250,
    linkedTargetId: 'ambala_afs',
    linkedHotspotId: 'western_sector',
    hubSystemsSummary: ['S-400 Triumf', 'SPYDER-MR', 'Akash', 'SAMAR', 'DRDO C-UAS Dome', 'IACCS C2'],
    estimatedInventoryNote:
      'OSINT estimate: Deep-echelon S-400 coverage linking Punjab forward bases, Ladakh approaches, and the National Capital Region.',
  },
  {
    id: 'ind-s400-siliguri',
    name: 'S-400 Regiment #4 (Eastern / Siliguri)',
    sectorLabel: 'Hasimara / Siliguri-Assam NE',
    faction: 'india',
    tier: 'strategic_bmd',
    presetId: 's400',
    position: { lat: 26.70, lng: 89.37 },
    envelopeRangeKm: 250,
    linkedTargetId: 'hasimara_afs',
    linkedHotspotId: 'arunachal',
    hubSystemsSummary: ['S-400 Triumf', 'Barak-8 MRSAM', 'Akash', 'SAMAR', 'DRDO C-UAS Dome', 'IACCS C2'],
    estimatedInventoryNote:
      'OSINT estimate: Eastern sector S-400 umbrella guarding the Siliguri Corridor, Chumbi Valley approaches, and Lower Assam airbases.',
  },
  {
    id: 'ind-bmd-delhi',
    name: 'Delhi NCR BMD Shield',
    sectorLabel: 'HQ WAC / National Capital Region',
    faction: 'india',
    tier: 'strategic_bmd',
    presetId: 'bmd_ad1',
    position: { lat: 28.58, lng: 77.15 },
    envelopeRangeKm: 180,
    linkedTargetId: 'hq_wac_delhi',
    linkedHotspotId: 'delhi_ncr',
    hubSystemsSummary: ['Phase-I BMD (PDV/AAD)', 'Swordfish LRTR', 'S-400 NCR', 'Barak-8', 'DRDO C-UAS Dome', 'IACCS C2'],
    estimatedInventoryNote:
      'Public 2026 status: Phase-I (PDV/AAD) + Swordfish LRTR provide the operational NCR BMD shield; Phase-II (AD-1/AD-2) completed mid-2026 trials toward induction.',
  },
  {
    id: 'ind-mrsam-jaisalmer',
    name: 'Barak-8 / MRSAM (Jaisalmer West)',
    sectorLabel: 'Jaisalmer / Thar Forward',
    faction: 'india',
    tier: 'medium_sam',
    presetId: 'barak_8',
    position: { lat: 26.89, lng: 70.87 },
    envelopeRangeKm: 100,
    linkedTargetId: 'jaisalmer_afs',
    linkedHotspotId: 'western_sector',
    hubSystemsSummary: ['Barak-8 MRSAM', 'Akash Prime', 'SAMAR', 'DRDO C-UAS Dome', 'IACCS C2'],
    estimatedInventoryNote:
      'OSINT estimate: Forward IAF/Army MRSAM regiment shielding western desert airfields and armored corridors.',
  },
  {
    id: 'ind-mrsam-leh',
    name: 'Barak-8 & Akash Prime (Ladakh Sector)',
    sectorLabel: 'Leh / Indus-LAC Approaches',
    faction: 'india',
    tier: 'medium_sam',
    presetId: 'barak_8',
    position: { lat: 34.14, lng: 77.55 },
    envelopeRangeKm: 100,
    linkedTargetId: 'leh_afs',
    linkedHotspotId: 'ladakh',
    hubSystemsSummary: ['Barak-8 MRSAM', 'Akash Prime', 'SAMAR', 'DRDO C-UAS Dome', 'VHF EWR', 'IACCS C2'],
    estimatedInventoryNote:
      'OSINT estimate: High-altitude Akash Prime & MRSAM batteries defending the Indus Valley and Ladakh LAC approaches.',
  },
  {
    id: 'ind-mrsam-chabua',
    name: 'Barak-8 & SPYDER-MR (Upper Assam)',
    sectorLabel: 'Chabua / Eastern LAC',
    faction: 'india',
    tier: 'medium_sam',
    presetId: 'barak_8',
    position: { lat: 27.46, lng: 95.12 },
    envelopeRangeKm: 100,
    linkedTargetId: 'chabua_afs',
    linkedHotspotId: 'arunachal',
    hubSystemsSummary: ['Barak-8 MRSAM', 'SPYDER-MR', 'Akash', 'SAMAR', 'DRDO C-UAS Dome', 'IACCS C2'],
    estimatedInventoryNote:
      'OSINT estimate: Layered medium-range air defense protecting Upper Assam airbases and Arunachal mountain passes.',
  },
  {
    id: 'ind-mrsam-karwar',
    name: 'Barak-8 Coastal Shield (Karwar)',
    sectorLabel: 'INS Kadamba / Arabian Sea',
    faction: 'india',
    tier: 'medium_sam',
    presetId: 'barak_8',
    position: { lat: 14.76, lng: 74.13 },
    envelopeRangeKm: 100,
    linkedTargetId: 'ins_kadamba_karwar',
    linkedHotspotId: 'karwar_coast',
    hubSystemsSummary: ['Barak-8 LRSAM/MRSAM', 'Akash', 'DRDO C-UAS Dome', 'VHF EWR', 'IACCS/Trigun C2'],
    estimatedInventoryNote:
      'OSINT estimate: West Coast naval base air-defense umbrella linked with Indian Navy Trigun maritime picture.',
  },
  {
    id: 'ind-spyder-pathankot',
    name: 'SPYDER-MR & Akash (Pathankot-Bhuj)',
    sectorLabel: 'Pathankot / Northern Punjab',
    faction: 'india',
    tier: 'medium_sam',
    presetId: 'spyder_mr',
    position: { lat: 32.23, lng: 75.63 },
    envelopeRangeKm: 50,
    linkedTargetId: 'pathankot_afs',
    linkedHotspotId: 'western_sector',
    hubSystemsSummary: ['SPYDER-MR', 'Akash', 'SAMAR', 'DRDO C-UAS Dome', 'IACCS C2'],
    estimatedInventoryNote:
      'OSINT estimate: Quick-reaction SPYDER-MR and Akash squadrons guarding forward Jammu–Punjab airfields.',
  },
  {
    id: 'ind-cuas-western',
    name: 'SAMAR & DRDO C-UAS Belt (Western AFS)',
    sectorLabel: 'Bhuj / Kutch Coastal Point Defense',
    faction: 'india',
    tier: 'shorad_cuas',
    presetId: 'cuas_ew_dome',
    position: { lat: 23.29, lng: 69.67 },
    envelopeRangeKm: 18,
    linkedTargetId: 'bhuj_afs',
    linkedHotspotId: 'western_sector',
    hubSystemsSummary: ['SAMAR / Pechora-U', 'DRDO D4 / Akash Tarang C-UAS', 'L-70 Upgraded AAA', 'Akash'],
    estimatedInventoryNote:
      'OSINT estimate: Point-defense SAMAR batteries and DRDO D4 / Akash Tarang soft-kill C-UAS domes guarding coastal Kutch airfields.',
  },
  {
    id: 'ind-cuas-srinagar',
    name: 'SAMAR & C-UAS Dome (Kashmir Valley)',
    sectorLabel: 'Srinagar / Pir Panjal Corridor',
    faction: 'india',
    tier: 'shorad_cuas',
    presetId: 'samar_shorad',
    position: { lat: 33.99, lng: 74.77 },
    envelopeRangeKm: 18,
    linkedTargetId: 'srinagar_afs',
    linkedHotspotId: 'ladakh',
    hubSystemsSummary: ['SAMAR SHORAD', 'DRDO D4 C-UAS Dome', 'SPYDER-MR', 'IACCS C2'],
    estimatedInventoryNote:
      'OSINT estimate: Close-in airbase SHORAD & Counter-UAS soft-kill ring protecting Srinagar AFS against low-flying drones and cruise missiles.',
  },
  {
    id: 'ind-cuas-tezpur',
    name: 'SAMAR & C-UAS Complex (Tezpur)',
    sectorLabel: 'Tezpur / Brahmaputra Valley',
    faction: 'india',
    tier: 'shorad_cuas',
    presetId: 'cuas_ew_dome',
    position: { lat: 26.71, lng: 92.79 },
    envelopeRangeKm: 18,
    linkedTargetId: 'tezpur_afs',
    linkedHotspotId: 'arunachal',
    hubSystemsSummary: ['DRDO C-UAS / EW Dome', 'SAMAR SHORAD', 'Akash', 'Barak-8'],
    estimatedInventoryNote:
      'OSINT estimate: Terminal SHORAD & electronic C-UAS dome shielding central Assam fighter base against OWA drones.',
  },
  {
    id: 'ind-awacs-west',
    name: 'Phalcon / Netra AEW&C (Western Orbit)',
    sectorLabel: 'Western Air Command CAP',
    faction: 'india',
    tier: 'sensor_c2',
    presetId: 'awacs',
    position: { lat: 28.85, lng: 75.10 },
    envelopeRangeKm: 320,
    linkedTargetId: 'ambala_afs',
    linkedHotspotId: 'western_sector',
    hubSystemsSummary: ['A-50EI Phalcon AWACS', 'Netra Mk1 AEW&C', 'IACCS Datalink'],
    estimatedInventoryNote:
      'OSINT estimate: Airborne look-down radar orbit cueing ground SAMs across flat Punjab/Rajasthan approaches via IACCS.',
  },
  {
    id: 'ind-awacs-east',
    name: 'Netra AEW&C (Eastern Orbit)',
    sectorLabel: 'Eastern Air Command CAP',
    faction: 'india',
    tier: 'sensor_c2',
    presetId: 'awacs',
    position: { lat: 26.35, lng: 91.65 },
    envelopeRangeKm: 320,
    linkedTargetId: 'chabua_afs',
    linkedHotspotId: 'arunachal',
    hubSystemsSummary: ['Netra Mk1 AEW&C', 'Mountain EWRs', 'IACCS Datalink'],
    estimatedInventoryNote:
      'OSINT estimate: Brahmaputra valley AEW&C patrol looking over Himalayan ridge shadows to cue eastern LAC SAMs.',
  },
  {
    id: 'ind-c2-iaccs',
    name: 'IACCS / Akashteer / Trigun Unified C2',
    sectorLabel: 'Central Integrated AD Network',
    faction: 'india',
    tier: 'sensor_c2',
    presetId: 'iaccs_c2',
    position: { lat: 28.42, lng: 79.45 },
    envelopeRangeKm: 280,
    linkedTargetId: 'bareilly_afs',
    linkedHotspotId: 'delhi_ncr',
    hubSystemsSummary: ['IAF IACCS', 'Indian Army Akashteer', 'Indian Navy Trigun', 'VHF/S-Band EWR Fusion'],
    estimatedInventoryNote:
      'Public 2026 status: Tri-service digital C2 backbone fusing IAF IACCS, Army Akashteer tactical air-defense nodes, and Navy Trigun sensors.',
  },

  // ── PAKISTAN (12 sites: 4 LR, 3 MR-SAM, 3 SHORAD & C-UAS, 2 AWACS/C2) ──────
  {
    id: 'pak-hq9be-sargodha',
    name: 'PAF HQ-9BE Long-Range SAM (Sargodha)',
    sectorLabel: 'PAF Mushaf Sargodha Hub',
    faction: 'pakistan',
    tier: 'strategic_bmd',
    presetId: 'hq9be',
    position: { lat: 32.05, lng: 72.67 },
    envelopeRangeKm: 260,
    linkedTargetId: 'paf_mushaf_sargodha',
    linkedHotspotId: 'strike_sargodha',
    hubSystemsSummary: ['PAF HQ-9BE (260 km)', 'HQ-16FE', 'Spada 2000-Plus', 'FM-90', 'C-UAS/EW Dome', 'PAF ADGES C2'],
    estimatedInventoryNote:
      'OSINT estimate: Premier PAF long-range HQ-9BE umbrella defending central Punjab combat airbases and Kirana sector.',
  },
  {
    id: 'pak-hq9be-rawalpindi',
    name: 'PAF HQ-9BE / HQ-9/P (Islamabad-Rawalpindi)',
    sectorLabel: 'Nur Khan / Capital Corridor',
    faction: 'pakistan',
    tier: 'strategic_bmd',
    presetId: 'hq9be',
    position: { lat: 33.62, lng: 73.10 },
    envelopeRangeKm: 260,
    linkedTargetId: 'paf_nur_khan',
    linkedHotspotId: 'strike_sargodha',
    hubSystemsSummary: ['PAF HQ-9BE', 'Army HQ-9/P', 'LY-80', 'Spada 2000-Plus', 'C-UAS/EW Dome'],
    estimatedInventoryNote:
      'OSINT estimate: Strategic multi-tier PAF & Army HIMADS shield defending Islamabad, Rawalpindi, and Potohar command sites.',
  },
  {
    id: 'pak-hq9p-lahore',
    name: 'Army HQ-9/P HIMADS (Lahore-Gujranwala)',
    sectorLabel: 'Eastern Punjab Sector',
    faction: 'pakistan',
    tier: 'strategic_bmd',
    presetId: 'hq9p',
    position: { lat: 31.52, lng: 74.36 },
    envelopeRangeKm: 125,
    linkedTargetId: 'lahore_sector',
    linkedHotspotId: 'strike_sargodha',
    hubSystemsSummary: ['Army HQ-9/P (125 km)', 'LY-80 / HQ-16', 'FM-90', 'HQ-17AE', 'C-UAS/EW Dome'],
    estimatedInventoryNote:
      'OSINT estimate: Pakistan Army Air Defence HQ-9/P regiment covering the Lahore–Gujranwala forward belt.',
  },
  {
    id: 'pak-hq9p-karachi',
    name: 'HQ-9/P & Coastal Shield (Karachi / Masroor)',
    sectorLabel: 'PAF Masroor / Arabian Sea',
    faction: 'pakistan',
    tier: 'strategic_bmd',
    presetId: 'hq9p',
    position: { lat: 24.89, lng: 66.94 },
    envelopeRangeKm: 125,
    linkedTargetId: 'paf_masroor_karachi',
    linkedHotspotId: 'strike_sargodha',
    hubSystemsSummary: ['HQ-9/P', 'HQ-16FE', 'FM-90', 'C-UAS/EW Dome', 'Coastal Radar'],
    estimatedInventoryNote:
      'OSINT estimate: Southern coastal HIMADS deployment protecting Karachi naval dockyards and PAF Masroor.',
  },
  {
    id: 'pak-hq16fe-bholari',
    name: 'PAF HQ-16FE MRAD (Bholari / Sindh)',
    sectorLabel: 'PAF Bholari / Lower Sindh',
    faction: 'pakistan',
    tier: 'medium_sam',
    presetId: 'hq16fe',
    position: { lat: 25.24, lng: 68.04 },
    envelopeRangeKm: 160,
    linkedTargetId: 'paf_bholari',
    linkedHotspotId: 'strike_sargodha',
    hubSystemsSummary: ['PAF HQ-16FE (160 km)', 'LY-80', 'FM-90', 'C-UAS/EW Dome'],
    estimatedInventoryNote:
      'OSINT estimate: Extended-range PAF HQ-16FE medium-range SAM guarding southern Sindh approaches from Kutch.',
  },
  {
    id: 'pak-ly80-multan',
    name: 'Army LY-80 / HQ-16 (Multan-Bahawalpur)',
    sectorLabel: 'Southern Punjab Sector',
    faction: 'pakistan',
    tier: 'medium_sam',
    presetId: 'ly80',
    position: { lat: 29.40, lng: 71.68 },
    envelopeRangeKm: 40,
    linkedTargetId: 'paf_multan_bahawalpur',
    linkedHotspotId: 'strike_sargodha',
    hubSystemsSummary: ['Army LY-80 / HQ-16', 'HQ-17AE', 'FM-90', 'C-UAS/EW Dome'],
    estimatedInventoryNote:
      'OSINT estimate: Mobile Army Air Defence LY-80 battalions shielding southern Punjab logistics and strike corridors.',
  },
  {
    id: 'pak-ly80-jacobabad',
    name: 'LY-80 & Spada 2000 (Jacobabad / Rafiqui)',
    sectorLabel: 'PAF Shahbaz / Upper Sindh',
    faction: 'pakistan',
    tier: 'medium_sam',
    presetId: 'ly80',
    position: { lat: 28.28, lng: 68.45 },
    envelopeRangeKm: 40,
    linkedTargetId: 'paf_shahbaz_jacobabad',
    linkedHotspotId: 'strike_sargodha',
    hubSystemsSummary: ['LY-80', 'Spada 2000-Plus', 'FM-90', 'C-UAS/EW Dome'],
    estimatedInventoryNote:
      'OSINT estimate: Medium/short-range desert airbase defense protecting upper Sindh forward airbases.',
  },
  {
    id: 'pak-spada-kamra',
    name: 'Spada 2000-Plus & C-UAS (Kamra Minhas)',
    sectorLabel: 'PAF Minhas / Attock Complex',
    faction: 'pakistan',
    tier: 'shorad_cuas',
    presetId: 'spada_2000',
    position: { lat: 33.87, lng: 72.40 },
    envelopeRangeKm: 25,
    linkedTargetId: 'paf_minhas_kamra',
    linkedHotspotId: 'strike_sargodha',
    hubSystemsSummary: ['Spada 2000-Plus', 'FM-90', 'KORKUT/ŞAHİN C-UAS/EW Dome', 'LY-80'],
    estimatedInventoryNote:
      'OSINT estimate: Dedicated PAF Spada 2000-Plus & C-UAS/EW point defense shielding the Pakistan Aeronautical Complex.',
  },
  {
    id: 'pak-hq17ae-rafiqui',
    name: 'HQ-17AE & FM-90 Point Defense (Rafiqui)',
    sectorLabel: 'PAF Rafiqui / Shorkot',
    faction: 'pakistan',
    tier: 'shorad_cuas',
    presetId: 'hq17a',
    position: { lat: 30.76, lng: 72.28 },
    envelopeRangeKm: 18,
    linkedTargetId: 'paf_rafiqui',
    linkedHotspotId: 'strike_sargodha',
    hubSystemsSummary: ['HQ-17AE Wheeled SHORAD', 'FM-90', 'C-UAS/EW Dome'],
    estimatedInventoryNote:
      'OSINT estimate: Mobile SHORAD & Counter-UAS soft-kill ring protecting central-southern Punjab airbases.',
  },
  {
    id: 'pak-cuas-skardu',
    name: 'FM-90 & C-UAS Dome (Skardu Forward)',
    sectorLabel: 'PAF Qadri / Karakoram Valley',
    faction: 'pakistan',
    tier: 'shorad_cuas',
    presetId: 'cuas_ew_dome',
    position: { lat: 35.34, lng: 75.52 },
    envelopeRangeKm: 15,
    linkedTargetId: 'paf_qadri_skardu',
    linkedHotspotId: 'strike_sargodha',
    hubSystemsSummary: ['C-UAS / EW Soft-Kill Dome', 'FM-90 SHORAD', 'Spada 2000-Plus'],
    estimatedInventoryNote:
      'OSINT estimate: High-altitude valley point defense and C-UAS jamming dome guarding Skardu forward operating base.',
  },
  {
    id: 'pak-erieye-central',
    name: 'Saab 2000 Erieye AEW&C (Central Orbit)',
    sectorLabel: 'Central Punjab PAF CAP',
    faction: 'pakistan',
    tier: 'sensor_c2',
    presetId: 'awacs',
    position: { lat: 31.15, lng: 71.95 },
    envelopeRangeKm: 320,
    linkedTargetId: 'paf_mushaf_sargodha',
    linkedHotspotId: 'strike_sargodha',
    hubSystemsSummary: ['Saab 2000 Erieye AEW&C', 'ZDK-03 Karakoram Eagle', 'PAF Link-17'],
    estimatedInventoryNote:
      'OSINT estimate: PAF airborne early-warning patrol providing low-altitude look-down coverage over the Punjab border.',
  },
  {
    id: 'pak-c2-adges',
    name: 'PAF / Army Service ADGES C2 Hubs',
    sectorLabel: 'Service-Level Air-Defense C2',
    faction: 'pakistan',
    tier: 'sensor_c2',
    presetId: 'iaccs_c2',
    position: { lat: 32.75, lng: 73.15 },
    envelopeRangeKm: 280,
    linkedTargetId: 'paf_nur_khan',
    linkedHotspotId: 'strike_sargodha',
    hubSystemsSummary: ['PAF ADGES (C4I)', 'Army Air Defence C2 (Separate)', 'Navy Fleet AD (Separate)'],
    estimatedInventoryNote:
      'OSINT architecture note: Unlike India’s unified IACCS + Akashteer or China’s WTC Joint C2, Pakistan operates distinct service-level networks (PAF, Army, Navy) with coordinated liaison.',
  },

  // ── CHINA WESTERN THEATER COMMAND (12 sites: 4 LR/BMD, 3 MR, 2 SHORAD, 3 C2)
  {
    id: 'chn-hq19-korla',
    name: 'HQ-19 Exo-BMD Umbrella (Xinjiang / Korla)',
    sectorLabel: 'Xinjiang Strategic BMD Belt',
    faction: 'china',
    tier: 'strategic_bmd',
    presetId: 'hq19',
    position: { lat: 40.25, lng: 83.20 },
    envelopeRangeKm: 220,
    linkedTargetId: 'plaaf_hotan',
    linkedHotspotId: 'strike_lhasa',
    hubSystemsSummary: ['HQ-19 Exo-BMD', 'Long-Range Phased-Array EWR', 'WTC Joint C2'],
    estimatedInventoryNote:
      'OSINT estimate: Strategic Xinjiang upper-tier HQ-19 BMD battery providing endo/exo-atmospheric ballistic defense across WTC depth.',
  },
  {
    id: 'chn-s400-hotan',
    name: 'S-400 / HQ-9B Brigade (Hotan Hub)',
    sectorLabel: 'PLAAF Hotan / Tarim Basin',
    faction: 'china',
    tier: 'strategic_bmd',
    presetId: 's400',
    position: { lat: 37.04, lng: 79.86 },
    envelopeRangeKm: 250,
    linkedTargetId: 'plaaf_hotan',
    linkedHotspotId: 'strike_lhasa',
    hubSystemsSummary: ['S-400 / HQ-9B', 'HQ-22', 'HQ-16B', 'HQ-17A', 'PLA C-UAS/EW Dome', 'WTC Joint C2'],
    estimatedInventoryNote:
      'OSINT estimate: Major PLAAF Hotan strategic SAM complex north of the Karakoram & Aksai Chin.',
  },
  {
    id: 'chn-hq9b-kashgar',
    name: 'HQ-9B Long-Range SAM (Kashgar)',
    sectorLabel: 'PLAAF Kashgar / Western Tarim',
    faction: 'china',
    tier: 'strategic_bmd',
    presetId: 'hq9b',
    position: { lat: 39.54, lng: 76.02 },
    envelopeRangeKm: 250,
    linkedTargetId: 'plaaf_kashgar',
    linkedHotspotId: 'strike_lhasa',
    hubSystemsSummary: ['HQ-9B', 'HQ-16B', 'HQ-17A', 'PLA C-UAS/EW Dome', 'WTC Joint C2'],
    estimatedInventoryNote:
      'OSINT estimate: Western Xinjiang HQ-9B air-defense site guarding Karakoram flank and Tarim airfields.',
  },
  {
    id: 'chn-hq9b-lhasa',
    name: 'HQ-9B / S-400 Brigade (Lhasa Gonggar)',
    sectorLabel: 'PLAAF Lhasa / Central Tibet',
    faction: 'china',
    tier: 'strategic_bmd',
    presetId: 'hq9b',
    position: { lat: 29.30, lng: 90.91 },
    envelopeRangeKm: 250,
    linkedTargetId: 'plaaf_lhasa_gonggar',
    linkedHotspotId: 'strike_lhasa',
    hubSystemsSummary: ['HQ-9B', 'HQ-22', 'HQ-16B', 'HQ-17A', 'PLA C-UAS/EW Dome', 'WTC Joint C2'],
    estimatedInventoryNote:
      'OSINT estimate: Central Tibetan plateau long-range SAM anchor defending Lhasa Gonggar and eastern LAC hubs.',
  },
  {
    id: 'chn-hq22-ngari',
    name: 'HQ-22 & HQ-16B (Ngari Gunsa)',
    sectorLabel: 'Western Tibet / Facing Ladakh',
    faction: 'china',
    tier: 'medium_sam',
    presetId: 'hq22',
    position: { lat: 32.11, lng: 80.05 },
    envelopeRangeKm: 170,
    linkedTargetId: 'plaaf_ngari_gunsa',
    linkedHotspotId: 'strike_lhasa',
    hubSystemsSummary: ['HQ-22 / FK-3', 'HQ-16B', 'HQ-17A', 'PLA C-UAS/EW Dome', 'WTC Joint C2'],
    estimatedInventoryNote:
      'OSINT estimate: High-altitude (~4,274 m) western Tibet SAM bastion directly facing Ladakh and Demchok corridors.',
  },
  {
    id: 'chn-hq22-shigatse',
    name: 'HQ-22 Brigade (Shigatse Peace)',
    sectorLabel: 'Southern Tibet / Facing Sikkim',
    faction: 'china',
    tier: 'medium_sam',
    presetId: 'hq22',
    position: { lat: 29.35, lng: 89.31 },
    envelopeRangeKm: 170,
    linkedTargetId: 'plaaf_shigatse_peace',
    linkedHotspotId: 'strike_lhasa',
    hubSystemsSummary: ['HQ-22', 'HQ-9B', 'HQ-16B', 'HQ-17A', 'PLA C-UAS/EW Dome'],
    estimatedInventoryNote:
      'OSINT estimate: Medium-to-long-range plateau SAM group overlooking Sikkim and Chumbi Valley approaches.',
  },
  {
    id: 'chn-hq16b-chamdo',
    name: 'HQ-16B & HQ-22A (Chamdo Bangda)',
    sectorLabel: 'Eastern Tibet / Arunachal Flank',
    faction: 'china',
    tier: 'medium_sam',
    presetId: 'hq16b',
    position: { lat: 30.55, lng: 97.11 },
    envelopeRangeKm: 70,
    linkedTargetId: 'plaaf_chamdo',
    linkedHotspotId: 'strike_lhasa',
    hubSystemsSummary: ['HQ-16B', 'HQ-17A', 'PLA C-UAS/EW Dome', 'Plateau EWR'],
    estimatedInventoryNote:
      'OSINT estimate: Eastern Tibetan plateau mobile SAM deployment guarding high-altitude forward staging airfields.',
  },
  {
    id: 'chn-hq17a-nyingchi',
    name: 'HQ-17A & PLA C-UAS Dome (Nyingchi)',
    sectorLabel: 'PLAAF Nyingchi Mainling',
    faction: 'china',
    tier: 'shorad_cuas',
    presetId: 'hq17a',
    position: { lat: 29.30, lng: 94.34 },
    envelopeRangeKm: 18,
    linkedTargetId: 'plaaf_nyingchi_mainling',
    linkedHotspotId: 'strike_lhasa',
    hubSystemsSummary: ['HQ-17A Wheeled SHORAD', 'PLA C-UAS / EW Dome', 'HQ-9B Detachment', 'HQ-16B'],
    estimatedInventoryNote:
      'OSINT estimate: Yarlung Tsangpo valley point-defense HQ-17A & Counter-UAS EW dome shielding forward Arunachal strike base.',
  },
  {
    id: 'chn-cuas-hotan',
    name: 'PLA C-UAS / EW Soft-Kill Dome (Aksai Depth)',
    sectorLabel: 'Hotan-Ngari Airfield Point Defense',
    faction: 'china',
    tier: 'shorad_cuas',
    presetId: 'cuas_ew_dome',
    position: { lat: 35.85, lng: 79.45 },
    envelopeRangeKm: 15,
    linkedTargetId: 'plaaf_hotan',
    linkedHotspotId: 'strike_lhasa',
    hubSystemsSummary: ['PLA C-UAS / EW Soft-Kill Dome', 'HQ-17A SHORAD', 'Type 625E AAA/SAM'],
    estimatedInventoryNote:
      'OSINT estimate: Electronic C-UAS jamming and close-in SHORAD point defense along Western Xinjiang/Aksai Chin staging logistics.',
  },
  {
    id: 'chn-kj500-tibet',
    name: 'KJ-500 AWACS (Tibetan Plateau Orbit)',
    sectorLabel: 'WTC Airborne Look-Down CAP',
    faction: 'china',
    tier: 'sensor_c2',
    presetId: 'awacs',
    position: { lat: 31.35, lng: 86.45 },
    envelopeRangeKm: 320,
    linkedTargetId: 'plaaf_lhasa_gonggar',
    linkedHotspotId: 'strike_lhasa',
    hubSystemsSummary: ['KJ-500 AEW&C', 'WTC Joint Datalink', 'Stealth-Cueing VHF/AESA Fusion'],
    estimatedInventoryNote:
      'OSINT estimate: PLAAF KJ-500 orbit mitigating Himalayan terrain shadows over the Tibetan Plateau.',
  },
  {
    id: 'chn-ewr-ganbala',
    name: 'JY-27A VHF Plateau EWR (Ganba La)',
    sectorLabel: 'Ganba La / Chumbi-Doklam Ridge',
    faction: 'china',
    tier: 'sensor_c2',
    presetId: 'ewr_vhf',
    position: { lat: 29.18, lng: 90.62 },
    envelopeRangeKm: 360,
    linkedTargetId: 'plaaf_shigatse_peace',
    linkedHotspotId: 'strike_lhasa',
    hubSystemsSummary: ['JY-27A VHF Counter-Stealth EWR', 'High-Altitude Ridge Radome (~5,300 m)', 'WTC Joint C2'],
    estimatedInventoryNote:
      'OSINT estimate: Famous high-altitude Tibetan ridge radar station providing counter-stealth VHF early warning into eastern India.',
  },
  {
    id: 'chn-c2-wtc',
    name: 'WTC Joint Integrated C2 Hub',
    sectorLabel: 'Western Theater Command C4ISR',
    faction: 'china',
    tier: 'sensor_c2',
    presetId: 'iaccs_c2',
    position: { lat: 33.40, lng: 89.20 },
    envelopeRangeKm: 280,
    linkedTargetId: 'plaaf_lhasa_gonggar',
    linkedHotspotId: 'strike_lhasa',
    hubSystemsSummary: ['PLA WTC Joint C2', 'Integrated PLAAF/PLA-GF Air-Defense Datalink', 'KJ-500 + JY-27A Fusion'],
    estimatedInventoryNote:
      'OSINT architecture note: Unified Western Theater Command Joint C2 linking PLAAF SAM brigades, PLA Ground Force SHORAD, and KJ-500/VHF EWR sensors.',
  },
];

export const STRATEGIC_COUNTRY_SUMMARIES: readonly StrategicCountrySummary[] = [
  {
    faction: 'india',
    title: 'India (IAF · Army · Navy)',
    colorHex: STRATEGIC_FACTION_COLORS.india,
    c2ArchitectureNote: 'Unified IACCS + Akashteer + Trigun tri-service digital C2',
    tierCounts: {
      strategic_bmd: STRATEGIC_SITES.filter((s) => s.faction === 'india' && s.tier === 'strategic_bmd').length,
      medium_sam: STRATEGIC_SITES.filter((s) => s.faction === 'india' && s.tier === 'medium_sam').length,
      shorad_cuas: STRATEGIC_SITES.filter((s) => s.faction === 'india' && s.tier === 'shorad_cuas').length,
      sensor_c2: STRATEGIC_SITES.filter((s) => s.faction === 'india' && s.tier === 'sensor_c2').length,
    },
    highlights: [
      '4× S-400 Regiments + Delhi Phase-I BMD (Phase-II AD-1/AD-2 mid-2026 trials)',
      'Barak-8 MRSAM, Akash / Prime, SPYDER-MR, SAMAR & DRDO C-UAS Domes',
    ],
  },
  {
    faction: 'pakistan',
    title: 'Pakistan (PAF · Army AD)',
    colorHex: STRATEGIC_FACTION_COLORS.pakistan,
    c2ArchitectureNote: 'Separate service-level networks (PAF ADGES / Army / Navy)',
    tierCounts: {
      strategic_bmd: STRATEGIC_SITES.filter((s) => s.faction === 'pakistan' && s.tier === 'strategic_bmd').length,
      medium_sam: STRATEGIC_SITES.filter((s) => s.faction === 'pakistan' && s.tier === 'medium_sam').length,
      shorad_cuas: STRATEGIC_SITES.filter((s) => s.faction === 'pakistan' && s.tier === 'shorad_cuas').length,
      sensor_c2: STRATEGIC_SITES.filter((s) => s.faction === 'pakistan' && s.tier === 'sensor_c2').length,
    },
    highlights: [
      'PAF HQ-9BE (260 km), HQ-16FE (160 km) + Army HQ-9/P & LY-80',
      'Spada 2000-Plus, FM-90, HQ-17AE, KORKUT/ŞAHİN C-UAS & Erieye AEW&C',
    ],
  },
  {
    faction: 'china',
    title: 'China (Western Theater Cmd)',
    colorHex: STRATEGIC_FACTION_COLORS.china,
    c2ArchitectureNote: 'Unified WTC Joint C2 (PLAAF + PLA-GF + KJ-500 / JY-27A)',
    tierCounts: {
      strategic_bmd: STRATEGIC_SITES.filter((s) => s.faction === 'china' && s.tier === 'strategic_bmd').length,
      medium_sam: STRATEGIC_SITES.filter((s) => s.faction === 'china' && s.tier === 'medium_sam').length,
      shorad_cuas: STRATEGIC_SITES.filter((s) => s.faction === 'china' && s.tier === 'shorad_cuas').length,
      sensor_c2: STRATEGIC_SITES.filter((s) => s.faction === 'china' && s.tier === 'sensor_c2').length,
    },
    highlights: [
      'HQ-19 Exo-BMD (Xinjiang), S-400 & HQ-9B across Hotan, Kashgar & Lhasa',
      'HQ-22, HQ-16B, HQ-17A, PLA C-UAS Domes, KJ-500 & Ganba La VHF EWR',
    ],
  },
];

export interface StrategicQuickJump {
  readonly id: string;
  readonly label: string;
  readonly mode: 'defend' | 'strike';
  readonly targetId: string;
  readonly hotspotId: HotspotId;
  readonly faction: StrategicFaction;
}

export const STRATEGIC_QUICK_JUMPS: readonly StrategicQuickJump[] = [
  {
    id: 'qj-delhi-defend',
    label: 'Defend Delhi NCR (BMD + Full IADS)',
    mode: 'defend',
    targetId: 'hq_wac_delhi',
    hotspotId: 'delhi_ncr',
    faction: 'india',
  },
  {
    id: 'qj-sargodha-strike',
    label: 'Strike PAF Sargodha (Full Pak IADS)',
    mode: 'strike',
    targetId: 'paf_mushaf_sargodha',
    hotspotId: 'strike_sargodha',
    faction: 'pakistan',
  },
  {
    id: 'qj-hotan-strike',
    label: 'Strike PLAAF Hotan (Full WTC IADS)',
    mode: 'strike',
    targetId: 'plaaf_hotan',
    hotspotId: 'strike_lhasa',
    faction: 'china',
  },
  {
    id: 'qj-chabua-defend',
    label: 'Defend Chabua AFS (Eastern LAC)',
    mode: 'defend',
    targetId: 'chabua_afs',
    hotspotId: 'arunachal',
    faction: 'india',
  },
];

interface FullSpectrumSlot {
  readonly presetId: RadarPresetId;
  readonly label: string;
  readonly offsetDistM: number;
  readonly bearingDeg: number;
}

/**
 * Deterministically assembles a target's complete, faction-legal Full-Spectrum Layered Defense
 * package (`<= 8` sites: LR/BMD + MR-SAM + SHORAD + C-UAS/EW Dome + Sensor + C2) so tactical
 * DEM viewsheds and Monte Carlo stay fast on desktop and mobile Safari.
 */
export function getFullSpectrumDefenseForTarget(targetId: string): readonly RadarSite[] {
  const target = DEFENDED_TARGET_MAP[targetId];
  if (!target) {
    return [];
  }

  const faction: OperatorFaction = target.defenderFaction;
  const shortTag = target.name.split(' ')[0] ?? 'Sector';
  let slots: readonly FullSpectrumSlot[];

  if (faction === 'india') {
    if (target.id === 'hq_wac_delhi') {
      slots = [
        { presetId: 'swordfish_lrtr', label: 'Swordfish LRTR', offsetDistM: 32_000, bearingDeg: 295 },
        { presetId: 'bmd_ad2', label: 'AD-2 Exo-BMD', offsetDistM: 20_000, bearingDeg: 335 },
        { presetId: 'bmd_ad1', label: 'AD-1 Endo-BMD', offsetDistM: 14_000, bearingDeg: 255 },
        { presetId: 's400', label: 'S-400 NCR', offsetDistM: 12_000, bearingDeg: 45 },
        { presetId: 'barak_8', label: 'Barak-8 NCR', offsetDistM: 8_500, bearingDeg: 135 },
        { presetId: 'samar_shorad', label: 'SAMAR Point', offsetDistM: 3_500, bearingDeg: 210 },
        { presetId: 'cuas_ew_dome', label: 'DRDO C-UAS Dome', offsetDistM: 1_500, bearingDeg: 90 },
        { presetId: 'iaccs_c2', label: 'IACCS C2 Hub', offsetDistM: 11_000, bearingDeg: 165 },
      ];
    } else {
      slots = [
        { presetId: 's400', label: `S-400 ${shortTag}`, offsetDistM: 16_000, bearingDeg: 20 },
        { presetId: 'barak_8', label: `Barak-8 ${shortTag}`, offsetDistM: 11_000, bearingDeg: 100 },
        { presetId: 'spyder_mr', label: `SPYDER-MR ${shortTag}`, offsetDistM: 7_500, bearingDeg: 260 },
        { presetId: 'akash_ng', label: `Akash ${shortTag}`, offsetDistM: 5_500, bearingDeg: 190 },
        { presetId: 'samar_shorad', label: `SAMAR ${shortTag}`, offsetDistM: 3_000, bearingDeg: 320 },
        { presetId: 'cuas_ew_dome', label: `DRDO C-UAS ${shortTag}`, offsetDistM: 1_400, bearingDeg: 60 },
        { presetId: 'ewr_vhf', label: `VHF EWR ${shortTag}`, offsetDistM: 20_000, bearingDeg: 150 },
        { presetId: 'iaccs_c2', label: `IACCS C2 ${shortTag}`, offsetDistM: 12_000, bearingDeg: 220 },
      ];
    }
  } else if (faction === 'pakistan') {
    slots = [
      { presetId: 'hq9be', label: `HQ-9BE ${shortTag}`, offsetDistM: 16_000, bearingDeg: 260 },
      { presetId: 'hq9p', label: `HQ-9/P ${shortTag}`, offsetDistM: 12_000, bearingDeg: 70 },
      { presetId: 'hq16fe', label: `HQ-16FE ${shortTag}`, offsetDistM: 9_000, bearingDeg: 150 },
      { presetId: 'ly80', label: `LY-80 ${shortTag}`, offsetDistM: 6_500, bearingDeg: 330 },
      { presetId: 'spada_2000', label: `Spada 2000 ${shortTag}`, offsetDistM: 4_000, bearingDeg: 25 },
      { presetId: 'hq17a', label: `HQ-17AE ${shortTag}`, offsetDistM: 2_800, bearingDeg: 205 },
      { presetId: 'cuas_ew_dome', label: `C-UAS/EW ${shortTag}`, offsetDistM: 1_400, bearingDeg: 110 },
      { presetId: 'iaccs_c2', label: `PAF ADGES C2`, offsetDistM: 13_000, bearingDeg: 290 },
    ];
  } else if (faction === 'china') {
    const isHub = target.id === 'plaaf_hotan' || target.id === 'plaaf_lhasa_gonggar';
    slots = [
      ...(isHub
        ? [{ presetId: 's400' as const, label: `S-400 ${shortTag}`, offsetDistM: 17_000, bearingDeg: 15 }]
        : [{ presetId: 'hq9b' as const, label: `HQ-9B ${shortTag}`, offsetDistM: 15_000, bearingDeg: 15 }]),
      { presetId: 'hq9b', label: `HQ-9B Inner ${shortTag}`, offsetDistM: 11_000, bearingDeg: 125 },
      { presetId: 'hq22', label: `HQ-22 ${shortTag}`, offsetDistM: 8_500, bearingDeg: 245 },
      { presetId: 'hq16b', label: `HQ-16B ${shortTag}`, offsetDistM: 5_500, bearingDeg: 315 },
      { presetId: 'hq17a', label: `HQ-17A ${shortTag}`, offsetDistM: 3_000, bearingDeg: 65 },
      { presetId: 'cuas_ew_dome', label: `PLA C-UAS ${shortTag}`, offsetDistM: 1_400, bearingDeg: 185 },
      { presetId: 'ewr_vhf', label: `JY-27A VHF ${shortTag}`, offsetDistM: 21_000, bearingDeg: 350 },
      { presetId: 'iaccs_c2', label: `WTC Joint C2`, offsetDistM: 12_500, bearingDeg: 200 },
    ];
  } else if (faction === 'nato') {
    slots = [
      { presetId: 'patriot_pac3', label: `Patriot PAC-3 ${shortTag}`, offsetDistM: 12_000, bearingDeg: 210 },
      { presetId: 'sampt_ng', label: `SAMP/T NG ${shortTag}`, offsetDistM: 9_000, bearingDeg: 45 },
      { presetId: 'nasams3', label: `NASAMS-3 ${shortTag}`, offsetDistM: 4_500, bearingDeg: 135 },
      { presetId: 'cuas_ew_dome', label: `C-UAS/EW ${shortTag}`, offsetDistM: 1_500, bearingDeg: 300 },
      { presetId: 'ewr_vhf', label: `NATO EWR ${shortTag}`, offsetDistM: 18_000, bearingDeg: 270 },
      { presetId: 'iaccs_c2', label: `NATO IAMD C2`, offsetDistM: 13_000, bearingDeg: 180 },
    ];
  } else {
    slots = [
      { presetId: 's400', label: `S-400 ${shortTag}`, offsetDistM: 14_000, bearingDeg: 200 },
      { presetId: 'pantsir_shorad', label: `Pantsir-S1 ${shortTag}`, offsetDistM: 4_000, bearingDeg: 30 },
      { presetId: 'cuas_ew_dome', label: `EW C-UAS ${shortTag}`, offsetDistM: 1_500, bearingDeg: 120 },
      { presetId: 'ewr_vhf', label: `Nebo-M VHF ${shortTag}`, offsetDistM: 18_000, bearingDeg: 290 },
      { presetId: 'iaccs_c2', label: `IADS C2 Node`, offsetDistM: 11_000, bearingDeg: 160 },
    ];
  }

  return slots.slice(0, 8).map((slot, idx) =>
    createRadarFromPreset(
      slot.presetId,
      destinationPoint(target.position, slot.bearingDeg, slot.offsetDistM),
      `fs-${target.id}-${idx + 1}`,
      { label: slot.label },
    ),
  );
}
