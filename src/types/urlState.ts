import type { HotspotId, RadarPresetId, ThreatPresetId } from './domain';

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
];

/** Short-key compact JSON serialized into #s=<lz-string> */
export interface CompactScenarioV1 {
  readonly v: 1;
  readonly h?: HotspotId;
  readonly c: readonly [lng: number, lat: number, zoom: number];
  readonly b: 0 | 1;
  readonly t: readonly [altM: number, ref: 'a' | 'm', rcs: number];
  readonly r: readonly CompactRadarV1[];
  readonly p?: {
    readonly th: ThreatPresetId;
    readonly wp: readonly (readonly [lng: number, lat: number])[];
  };
}
