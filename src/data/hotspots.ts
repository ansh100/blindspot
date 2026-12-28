import type { GeoPoint, HotspotId, HotspotPreset, RadarPresetId, RadarSite } from '../types';
import { createRadarFromPreset, S400_40V6M_MOUNT_M } from './radarPresets';

function hotspotRadar(
  presetId: RadarPresetId,
  position: GeoPoint,
  overrides: Partial<Omit<RadarSite, 'id' | 'presetId' | 'position'>>,
): Omit<RadarSite, 'id'> {
  const { id: _ignored, ...rest } = createRadarFromPreset(presetId, position, 'hotspot-tpl', overrides);
  void _ignored;
  return rest;
}

export const HOTSPOTS: readonly HotspotPreset[] = [
  {
    id: 'ladakh',
    name: 'Ladakh / Himalayas',
    shortName: 'Ladakh',
    regionTag: 'HIGH ALTITUDE',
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
      hotspotRadar('hq9b', { lat: 33.92, lng: 79.45 }, {
        label: 'HQ-9B East Ridge',
        enabled: false,
        sectorAzimuthDeg: 270,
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
    id: 'taiwan_strait',
    name: 'Taiwan Strait',
    shortName: 'Taiwan Strait',
    regionTag: 'MARITIME / MOUNTAIN',
    description:
      'Toggle AWACS East Orbit off and on to see airborne look-down erase Earth-curvature and Central Mountain Range shadows.',
    camera: {
      center: [120.2, 24.3],
      zoom: 6.8,
    },
    defaultTarget: {
      altitudeMeters: 100,
      altitudeReference: 'msl',
      rcsM2: 0.1,
      rcsPresetId: 'cruise_missile',
    },
    defaultThreatId: 'cruise_missile',
    radars: [
      hotspotRadar('patriot_pac3', { lat: 24.18, lng: 120.58 }, {
        label: 'Patriot West Coast',
        sectorEnabled: true,
        sectorWidthDeg: 120,
        sectorAzimuthDeg: 280,
      }),
      hotspotRadar('hq9b', { lat: 24.92, lng: 118.88 }, {
        label: 'HQ-9B Fujian Coast',
        enabled: false,
        sectorAzimuthDeg: 110,
      }),
      hotspotRadar('awacs', { lat: 23.62, lng: 121.95 }, {
        label: 'AWACS East Orbit',
        mountHeightMeters: 9000,
        mountReference: 'msl',
      }),
    ],
    sampleWaypoints: [
      { lat: 24.65, lng: 118.92 },
      { lat: 24.42, lng: 119.72 },
      { lat: 24.22, lng: 120.52 },
      { lat: 24.16, lng: 121.18 },
    ],
  },
  {
    id: 'black_sea',
    name: 'Black Sea Coast',
    shortName: 'Black Sea',
    regionTag: 'COASTAL HORIZON',
    description:
      'Coastal cliffs and flat maritime approaches highlight sea-skimming horizon limits and short-range Pantsir point defense.',
    camera: {
      center: [32.6, 44.7],
      zoom: 6.3,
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
        sectorAzimuthDeg: 225,
      }),
      hotspotRadar('pantsir_shorad', { lat: 45.28, lng: 36.48 }, {
        label: 'Pantsir Strait Guard',
      }),
      hotspotRadar('patriot_pac3', { lat: 44.22, lng: 28.62 }, {
        label: 'Patriot West Sector',
        enabled: false,
        sectorEnabled: true,
        sectorWidthDeg: 120,
        sectorAzimuthDeg: 85,
      }),
    ],
    sampleWaypoints: [
      { lat: 43.92, lng: 31.45 },
      { lat: 44.18, lng: 32.85 },
      { lat: 44.48, lng: 33.42 },
    ],
  },
  {
    id: 'persian_gulf',
    name: 'Persian Gulf',
    shortName: 'Persian Gulf',
    regionTag: 'STRAIT / CHOKEPOINT',
    description:
      'Low-lying coastal basins flanked by the Zagros mountains — enable AWACS Gulf Orbit to bridge inland valley blind spots.',
    camera: {
      center: [55.55, 26.35],
      zoom: 6.9,
    },
    defaultTarget: {
      altitudeMeters: 120,
      altitudeReference: 'agl',
      rcsM2: 0.05,
      rcsPresetId: 'owa_drone',
    },
    defaultThreatId: 'owa_drone',
    radars: [
      hotspotRadar('patriot_pac3', { lat: 25.45, lng: 55.55 }, {
        label: 'Patriot South Basin',
        sectorEnabled: true,
        sectorWidthDeg: 120,
        sectorAzimuthDeg: 35,
      }),
      hotspotRadar('s400', { lat: 27.18, lng: 56.28 }, {
        label: 'S-400 North Ridge',
        mountHeightMeters: S400_40V6M_MOUNT_M,
        mastExtended40V6M: true,
        sectorAzimuthDeg: 180,
      }),
      hotspotRadar('pantsir_shorad', { lat: 26.62, lng: 55.88 }, {
        label: 'Pantsir Strait Node',
      }),
      hotspotRadar('awacs', { lat: 25.85, lng: 53.95 }, {
        label: 'AWACS Gulf Orbit',
        enabled: false,
        mountHeightMeters: 9000,
        mountReference: 'msl',
      }),
    ],
    sampleWaypoints: [
      { lat: 27.05, lng: 57.15 },
      { lat: 26.42, lng: 56.35 },
      { lat: 25.92, lng: 55.78 },
      { lat: 25.38, lng: 55.32 },
    ],
  },
];

export const DEFAULT_HOTSPOT: HotspotPreset = HOTSPOTS[0]!;

export const HOTSPOT_MAP: Readonly<Record<HotspotId, HotspotPreset>> = {
  ladakh: HOTSPOTS[0]!,
  taiwan_strait: HOTSPOTS[1]!,
  black_sea: HOTSPOTS[2]!,
  persian_gulf: HOTSPOTS[3]!,
};

export function isHotspotId(value: string): value is HotspotId {
  return (
    value === 'ladakh' ||
    value === 'taiwan_strait' ||
    value === 'black_sea' ||
    value === 'persian_gulf'
  );
}
