import { destinationPoint, haversineDistanceMeters, initialBearingDeg } from '../physics/radarMath';
import type { DefendedTarget, GeoPoint, TargetSector } from '../types';

export const MAX_AUTO_ROUTE_KM = 280;
export const CAPPED_AUTO_ROUTE_KM = 250;

export const TARGET_SECTOR_LABELS: Readonly<Record<TargetSector, string>> = {
  northern_western: 'Northern / Western Airbases',
  eastern_lac: 'Eastern / LAC Airbases',
  c2_naval_infra: 'C2, Naval & Critical Infrastructure',
  regional_launch: 'Regional Airbases (Bilateral / Origins)',
};

export const TARGET_SECTOR_ORDER: readonly TargetSector[] = [
  'northern_western',
  'eastern_lac',
  'c2_naval_infra',
  'regional_launch',
];

/**
 * Verified public coordinates for 31 Indian Subcontinent defended assets & bilateral launch bases.
 * Unclassified educational dataset for terrain-aware air-defense operations research.
 */
export const DEFENDED_TARGET_CATALOG: readonly DefendedTarget[] = [
  // ── Northern / Western Airbases (12) ───────────────────────────────────────
  {
    id: 'leh_afs',
    name: 'Leh AFS',
    category: 'airbase',
    side: 'blue',
    sector: 'northern_western',
    position: { lat: 34.1353, lng: 77.5462 },
    keepOutRadiusKm: 20,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'High-altitude Indus Valley forward airbase (~3,256 m MSL) ringed by steep Ladakh ridges.',
  },
  {
    id: 'srinagar_afs',
    name: 'Srinagar AFS',
    category: 'airbase',
    side: 'blue',
    sector: 'northern_western',
    position: { lat: 33.9871, lng: 74.7743 },
    keepOutRadiusKm: 15,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Kashmir Valley forward airbase surrounded by Pir Panjal and Greater Himalayan ranges.',
  },
  {
    id: 'udhampur_afs',
    name: 'Udhampur AFS',
    category: 'airbase',
    side: 'blue',
    sector: 'northern_western',
    position: { lat: 32.9019, lng: 75.1561 },
    keepOutRadiusKm: 20,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Shivalik foothill logistics and rotary/fighter hub supporting Northern Command.',
  },
  {
    id: 'pathankot_afs',
    name: 'Pathankot AFS',
    category: 'airbase',
    side: 'blue',
    sector: 'northern_western',
    position: { lat: 32.2338, lng: 75.6346 },
    keepOutRadiusKm: 15,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Forward western airbase guarding the Jammu–Punjab corridor.',
  },
  {
    id: 'adampur_afs',
    name: 'Adampur AFS',
    category: 'airbase',
    side: 'blue',
    sector: 'northern_western',
    position: { lat: 31.4338, lng: 75.7588 },
    keepOutRadiusKm: 20,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Key Punjab plains fighter base with flat radar horizons toward the western border.',
  },
  {
    id: 'halwara_afs',
    name: 'Halwara AFS',
    category: 'airbase',
    side: 'blue',
    sector: 'northern_western',
    position: { lat: 30.7485, lng: 75.6298 },
    keepOutRadiusKm: 20,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Major central Punjab fighter wing operating over open agricultural plains.',
  },
  {
    id: 'ambala_afs',
    name: 'Ambala AFS',
    category: 'airbase',
    side: 'blue',
    sector: 'northern_western',
    position: { lat: 30.3681, lng: 76.8167 },
    keepOutRadiusKm: 25,
    hardening: 'hardened',
    leakersToNeutralize: 4,
    notes: 'Premier hardened western theater fighter base near the Shivalik transition.',
  },
  {
    id: 'bathinda_afs',
    name: 'Bathinda AFS',
    category: 'airbase',
    side: 'blue',
    sector: 'northern_western',
    position: { lat: 30.2700, lng: 74.7556 },
    keepOutRadiusKm: 15,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Forward southwestern Punjab airbase facing flat desert/plain approach vectors.',
  },
  {
    id: 'sirsa_afs',
    name: 'Sirsa AFS',
    category: 'airbase',
    side: 'blue',
    sector: 'northern_western',
    position: { lat: 29.5606, lng: 75.0061 },
    keepOutRadiusKm: 15,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Forward Haryana airbase providing depth along the western defense belt.',
  },
  {
    id: 'jodhpur_afs',
    name: 'Jodhpur AFS',
    category: 'airbase',
    side: 'blue',
    sector: 'northern_western',
    position: { lat: 26.2511, lng: 73.0489 },
    keepOutRadiusKm: 20,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Primary Thar Desert strike and air-defense hub with long flat-horizon approaches.',
  },
  {
    id: 'bhuj_afs',
    name: 'Bhuj AFS',
    category: 'airbase',
    side: 'blue',
    sector: 'northern_western',
    position: { lat: 23.2878, lng: 69.6702 },
    keepOutRadiusKm: 15,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Forward Kutch airbase overlooking the Rann salt marshes and coastal approaches.',
  },
  {
    id: 'naliya_afs',
    name: 'Naliya AFS',
    category: 'airbase',
    side: 'blue',
    sector: 'northern_western',
    position: { lat: 23.2223, lng: 68.8913 },
    keepOutRadiusKm: 15,
    hardening: 'moderate',
    leakersToNeutralize: 2,
    notes: 'Westernmost forward airbase near the Arabian Sea coastline and Sir Creek.',
  },

  // ── Eastern / LAC Airbases (4) ─────────────────────────────────────────────
  {
    id: 'bagdogra_afs',
    name: 'Bagdogra AFS',
    category: 'airbase',
    side: 'blue',
    sector: 'eastern_lac',
    position: { lat: 26.6833, lng: 88.3300 },
    keepOutRadiusKm: 20,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Strategic Siliguri Corridor airbase at the foot of the Sikkim Himalayas.',
  },
  {
    id: 'hasimara_afs',
    name: 'Hasimara AFS',
    category: 'airbase',
    side: 'blue',
    sector: 'eastern_lac',
    position: { lat: 26.6981, lng: 89.3689 },
    keepOutRadiusKm: 25,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Eastern theater fighter base adjacent to the Bhutan foothills and Chumbi sector.',
  },
  {
    id: 'tezpur_afs',
    name: 'Tezpur AFS',
    category: 'airbase',
    side: 'blue',
    sector: 'eastern_lac',
    position: { lat: 26.7122, lng: 92.7872 },
    keepOutRadiusKm: 20,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Brahmaputra Valley fighter hub backed by steep Arunachal Himalayan ridges.',
  },
  {
    id: 'chabua_afs',
    name: 'Chabua AFS',
    category: 'airbase',
    side: 'blue',
    sector: 'eastern_lac',
    position: { lat: 27.4573, lng: 95.1175 },
    keepOutRadiusKm: 20,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Upper Assam forward fighter base covering the easternmost LAC mountain passes.',
  },

  // ── C2, Naval & Critical Infrastructure (7) ────────────────────────────────
  {
    id: 'hq_wac_delhi',
    name: 'HQ Western Air Command Delhi',
    category: 'command_c2',
    side: 'blue',
    sector: 'c2_naval_infra',
    position: { lat: 28.5798, lng: 77.1514 },
    keepOutRadiusKm: 30,
    hardening: 'hardened',
    leakersToNeutralize: 2,
    notes: 'National capital region integrated air-defense and command node.',
  },
  {
    id: 'hq_eac_shillong',
    name: 'HQ Eastern Air Command Shillong',
    category: 'command_c2',
    side: 'blue',
    sector: 'c2_naval_infra',
    position: { lat: 25.5382, lng: 91.8266 },
    keepOutRadiusKm: 25,
    hardening: 'hardened',
    leakersToNeutralize: 2,
    notes: 'Meghalaya plateau C2 headquarters overlooking the Brahmaputra basin.',
  },
  {
    id: 'ins_kadamba_karwar',
    name: 'INS Kadamba Karwar',
    category: 'naval_base',
    side: 'blue',
    sector: 'c2_naval_infra',
    position: { lat: 14.7642, lng: 74.1284 },
    keepOutRadiusKm: 25,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Primary West Coast naval base flanked by Western Ghats coastal escarpments.',
  },
  {
    id: 'enc_visakhapatnam',
    name: 'Eastern Naval Command Visakhapatnam',
    category: 'naval_base',
    side: 'blue',
    sector: 'c2_naval_infra',
    position: { lat: 17.6890, lng: 83.2679 },
    keepOutRadiusKm: 25,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Bay of Bengal fleet headquarters sheltered by Eastern Ghats headlands.',
  },
  {
    id: 'bogibeel_bridge',
    name: 'Bogibeel Rail-Road Bridge',
    category: 'chokepoint',
    side: 'blue',
    sector: 'c2_naval_infra',
    position: { lat: 27.4086, lng: 94.7603 },
    keepOutRadiusKm: 15,
    hardening: 'soft',
    leakersToNeutralize: 1,
    notes: 'Critical double-deck Brahmaputra crossing supplying Upper Assam and Arunachal.',
  },
  {
    id: 'bhakra_dam',
    name: 'Bhakra Dam',
    category: 'energy_hydro',
    side: 'blue',
    sector: 'c2_naval_infra',
    position: { lat: 31.4111, lng: 76.4335 },
    keepOutRadiusKm: 20,
    hardening: 'moderate',
    leakersToNeutralize: 2,
    notes: 'Major Sutlej gorge concrete gravity dam nestled inside narrow Shivalik terrain.',
  },
  {
    id: 'jamnagar_refinery',
    name: 'Jamnagar Refinery',
    category: 'energy_hydro',
    side: 'blue',
    sector: 'c2_naval_infra',
    position: { lat: 22.3452, lng: 69.8596 },
    keepOutRadiusKm: 25,
    hardening: 'soft',
    leakersToNeutralize: 1,
    notes: 'High-value Gulf of Kutch energy refining complex vulnerable to low-flying coastal threats.',
  },

  // ── Regional Airbases (Bilateral Defense / Launch Origins) (8) ─────────────
  {
    id: 'paf_mushaf_sargodha',
    name: 'PAF Mushaf Sargodha',
    category: 'airbase',
    side: 'regional',
    sector: 'regional_launch',
    position: { lat: 32.0486, lng: 72.6653 },
    keepOutRadiusKm: 20,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Central Punjab regional airbase and major fighter operations hub.',
  },
  {
    id: 'paf_nur_khan',
    name: 'PAF Nur Khan',
    category: 'airbase',
    side: 'regional',
    sector: 'regional_launch',
    position: { lat: 33.6175, lng: 73.0989 },
    keepOutRadiusKm: 20,
    hardening: 'moderate',
    leakersToNeutralize: 3,
    notes: 'Potohar plateau airlift and command-adjacent regional airbase.',
  },
  {
    id: 'paf_minhas_kamra',
    name: 'PAF Minhas Kamra',
    category: 'airbase',
    side: 'regional',
    sector: 'regional_launch',
    position: { lat: 33.8689, lng: 72.4008 },
    keepOutRadiusKm: 20,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Aeronautical complex and northern regional airbase near Attock.',
  },
  {
    id: 'paf_rafiqui',
    name: 'PAF Rafiqui',
    category: 'airbase',
    side: 'regional',
    sector: 'regional_launch',
    position: { lat: 30.7581, lng: 72.2825 },
    keepOutRadiusKm: 20,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Southern Punjab plains strike airbase facing the Rajasthan/Punjab sector.',
  },
  {
    id: 'paf_shahbaz_jacobabad',
    name: 'PAF Shahbaz Jacobabad',
    category: 'airbase',
    side: 'regional',
    sector: 'regional_launch',
    position: { lat: 28.2844, lng: 68.4503 },
    keepOutRadiusKm: 20,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Upper Sindh forward desert airbase.',
  },
  {
    id: 'paf_bholari',
    name: 'PAF Bholari',
    category: 'airbase',
    side: 'regional',
    sector: 'regional_launch',
    position: { lat: 25.2431, lng: 68.0364 },
    keepOutRadiusKm: 20,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Coastal Sindh fighter base overlooking Arabian Sea and Kutch vectors.',
  },
  {
    id: 'paf_qadri_skardu',
    name: 'PAF Qadri Skardu',
    category: 'airbase',
    side: 'regional',
    sector: 'regional_launch',
    position: { lat: 35.3417, lng: 75.5225 },
    keepOutRadiusKm: 15,
    hardening: 'moderate',
    leakersToNeutralize: 2,
    notes: 'Karakoram Indus Valley high-altitude forward operating base.',
  },
  {
    id: 'plaaf_ngari_gunsa',
    name: 'PLAAF Ngari Gunsa',
    category: 'airbase',
    side: 'regional',
    sector: 'regional_launch',
    position: { lat: 32.1086, lng: 80.0528 },
    keepOutRadiusKm: 20,
    hardening: 'moderate',
    leakersToNeutralize: 3,
    notes: 'Western Tibetan Plateau high-altitude airfield (~4,274 m MSL) east of Ladakh.',
  },
  {
    id: 'plaaf_shigatse_peace',
    name: 'PLAAF Shigatse Peace',
    category: 'airbase',
    side: 'regional',
    sector: 'regional_launch',
    position: { lat: 29.3517, lng: 89.3069 },
    keepOutRadiusKm: 20,
    hardening: 'moderate',
    leakersToNeutralize: 3,
    notes: 'Central-southern Tibetan dual-use airbase (~3,782 m MSL) north of Sikkim and Siliguri.',
  },
  {
    id: 'plaaf_lhasa_gonggar',
    name: 'PLAAF Lhasa Gonggar',
    category: 'airbase',
    side: 'regional',
    sector: 'regional_launch',
    position: { lat: 29.298, lng: 90.912 },
    keepOutRadiusKm: 20,
    hardening: 'hardened',
    leakersToNeutralize: 3,
    notes: 'Major Tibetan Plateau hub airbase (~3,570 m MSL) facing the Eastern LAC sector.',
  },
  {
    id: 'plaaf_nyingchi_mainling',
    name: 'PLAAF Nyingchi Mainling',
    category: 'airbase',
    side: 'regional',
    sector: 'regional_launch',
    position: { lat: 29.3033, lng: 94.3353 },
    keepOutRadiusKm: 15,
    hardening: 'moderate',
    leakersToNeutralize: 2,
    notes: 'Yarlung Tsangpo valley forward airfield (~2,949 m MSL) north of Upper Assam and Arunachal.',
  },
];

export const DEFENDED_TARGET_MAP: Readonly<Record<string, DefendedTarget>> = Object.fromEntries(
  DEFENDED_TARGET_CATALOG.map((target) => [target.id, target]),
);

export const DEFAULT_DEFENDED_TARGET: DefendedTarget = DEFENDED_TARGET_CATALOG[0]!;

/**
 * Finds the nearest opposing-side base from the catalog (`regional` for `blue` targets,
 * `blue` for `regional` targets) to serve as a realistic attack launch origin.
 */
export function findNearestOpposingOrigin(target: DefendedTarget): DefendedTarget {
  const opposingSide = target.side === 'blue' ? 'regional' : 'blue';
  let best: DefendedTarget | null = null;
  let bestDistM = Number.POSITIVE_INFINITY;

  for (const candidate of DEFENDED_TARGET_CATALOG) {
    if (candidate.side !== opposingSide || candidate.id === target.id) {
      continue;
    }
    const dist = haversineDistanceMeters(candidate.position, target.position);
    if (dist < bestDistM) {
      bestDistM = dist;
      best = candidate;
    }
  }

  return best ?? DEFAULT_DEFENDED_TARGET;
}

/** Alias kept for clarity with Milestone 7 spec wording. */
export const findNearestRegionalOrigin = findNearestOpposingOrigin;

/**
 * Generates an attack corridor from an opposing origin directly to `target`.
 * If the straight-line distance exceeds 280 km, starts 250 km from `target`
 * along the exact bearing from `origin` toward `target` so DEM tile fetches stay fast.
 */
export function buildAttackRouteToTarget(
  origin: DefendedTarget,
  target: DefendedTarget,
): readonly GeoPoint[] {
  const distM = haversineDistanceMeters(origin.position, target.position);
  let startPoint: GeoPoint = origin.position;

  if (distM > MAX_AUTO_ROUTE_KM * 1000) {
    // Walk 250 km back from target along the exact inbound ray from origin.
    const bearingToOrigin = initialBearingDeg(target.position, origin.position);
    startPoint = destinationPoint(target.position, bearingToOrigin, CAPPED_AUTO_ROUTE_KM * 1000);
  }

  const routeDistM = haversineDistanceMeters(startPoint, target.position);
  const inboundBearing = initialBearingDeg(startPoint, target.position);
  const midpoint = destinationPoint(startPoint, inboundBearing, routeDistM * 0.5);

  return [startPoint, midpoint, target.position];
}
