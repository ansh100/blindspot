import type {
  AtmospherePreset,
  AttackAxis,
  GeoPoint,
  HotspotId,
  RadarPresetId,
  RadarSite,
  StandoffJammer,
  TargetProfile,
  ThreatPresetId,
} from './domain';

export type CompactRadarV1 = readonly [
  presetId: RadarPresetId,
  lng: number,
  lat: number,
  enabled: 0 | 1,
  rangeKm: number,
  mountM: number,
  mountRef: 'a' | 'm',
  mast40: 0 | 1,
  sectorOn: 0 | 1,
  sectorDeg: number,
  azimuthDeg: number,
  label?: string,
];

export type CompactCameraV1 = readonly [
  lng: number,
  lat: number,
  zoom: number,
  pitch?: number,
  bearing?: number,
  is3D?: 0 | 1,
];

export type CompactJammerV1 = readonly [
  enabled: 0 | 1,
  lng: number,
  lat: number,
  altM: number,
  powerKw: number,
  azDeg: number,
  beamDeg: number,
];

export type CompactSecondaryAxisV1 = readonly [
  label: string,
  wp: readonly (readonly [lng: number, lat: number])[],
];

/** Short-key compact JSON serialized into #s=<lz-string> */
export interface CompactScenarioV1 {
  readonly v: 1;
  readonly h?: HotspotId;
  readonly n?: string;
  readonly c: CompactCameraV1;
  readonly b: 0 | 1;
  readonly i?: 0 | 1;
  readonly at?: 'd' | 'm';
  readonly ew?: CompactJammerV1;
  readonly sp?: 0 | 1;
  readonly em?: readonly (0 | 1)[];
  readonly sa?: number;
  readonly ax?: readonly CompactSecondaryAxisV1[];
  readonly tw?: number;
  readonly sb?: 0 | 1;
  readonly t3?: 1;
  readonly t: readonly [altM: number, ref: 'a' | 'm', rcs: number];
  readonly r: readonly CompactRadarV1[];
  readonly p?: {
    readonly th: ThreatPresetId;
    readonly wp: readonly (readonly [lng: number, lat: number])[];
  };
}

export interface ScenarioCameraSnapshot {
  readonly center: GeoPoint;
  readonly zoom: number;
  readonly pitch: number;
  readonly bearing: number;
  readonly is3D: boolean;
}

export interface ShareableScenarioInput {
  readonly hotspotId: HotspotId;
  readonly customTitle?: string | null;
  readonly camera: ScenarioCameraSnapshot;
  readonly showBrochure: boolean;
  readonly networkedIaccs?: boolean;
  readonly atmosphere?: AtmospherePreset;
  readonly standoffJammer?: StandoffJammer;
  readonly selfProtectionJamming?: boolean;
  readonly seadArmCount?: number;
  readonly target: TargetProfile;
  readonly radars: readonly RadarSite[];
  readonly threatId: ThreatPresetId;
  readonly waypoints: readonly GeoPoint[];
  readonly secondaryAxes?: readonly AttackAxis[];
  readonly totWindowSec?: number;
  readonly sandboxUnlockFactions?: boolean;
}

export interface DecodedScenario {
  readonly hotspotId: HotspotId;
  readonly customTitle: string | null;
  readonly camera: ScenarioCameraSnapshot;
  readonly showBrochure: boolean;
  readonly networkedIaccs: boolean;
  readonly atmosphere: AtmospherePreset;
  readonly standoffJammer: StandoffJammer | null;
  readonly selfProtectionJamming: boolean;
  readonly seadArmCount: number;
  readonly target: TargetProfile;
  readonly radars: readonly RadarSite[];
  readonly threatId: ThreatPresetId;
  readonly waypoints: readonly GeoPoint[];
  readonly secondaryAxes: readonly AttackAxis[];
  readonly totWindowSec: number;
  readonly sandboxUnlockFactions: boolean;
}

export type DecodeUrlStateResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'ok'; readonly scenario: DecodedScenario }
  | { readonly kind: 'corrupted'; readonly reason: string };
