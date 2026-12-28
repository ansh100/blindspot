import {
  createRadarFromPreset,
  DEFENDED_TARGET_MAP,
  findNearestOpposingOrigin,
  HOTSPOT_MAP,
  MAX_LAT,
  MIN_LAT,
  normalizeAzimuth,
  RADAR_PRESETS,
  S400_40V6M_MOUNT_M,
  S400_DEFAULT_MOUNT_M,
  THREAT_PRESETS,
} from '../data';
import {
  destinationPoint,
  haversineDistanceMeters,
  initialBearingDeg,
} from '../physics/radarMath';
import type {
  AltitudeReference,
  DecodedScenario,
  DefendedTarget,
  GeoPoint,
  HotspotPreset,
  MonteCarloConfig,
  MonteCarloResult,
  PathAnalysisResult,
  RadarPresetId,
  RadarSite,
  TargetProfile,
  ThreatPresetId,
  ViewshedStats,
} from '../types';

export const MAX_RADARS = 12;
export const MAX_WAYPOINTS = 16;
export const MAX_RADAR_LABEL_LEN = 36;
export const MIN_SECTOR_WIDTH_DEG = 30;
export const MAX_SECTOR_WIDTH_DEG = 240;
export const MIN_AWACS_ALT_M = 6000;
export const MAX_AWACS_ALT_M = 12000;
export const MIN_CUSTOM_RANGE_KM = 10;
export const MAX_CUSTOM_RANGE_KM = 450;
export const MIN_CUSTOM_AGL_M = 2;
export const MAX_CUSTOM_AGL_M = 150;
export const MIN_CUSTOM_MSL_M = 500;
export const MAX_CUSTOM_MSL_M = 15000;
export const QUICK_DEFENSE_RADIUS_KM = 350;

export const DEFAULT_SIM_CONFIG: MonteCarloConfig = {
  trials: 100,
  seed: 4242,
  raidSize: 1,
  decoyCount: 0,
  arrivalMode: 'simultaneous_salvo',
  staggerIntervalSec: 12,
  doctrine: 'shoot_shoot_look',
  enforceKeepOut: true,
};

export type PlaybackSpeed = 1 | 10 | 30;

export type MapInteractionMode =
  | { readonly kind: 'idle' }
  | { readonly kind: 'place_new'; readonly presetId: RadarPresetId }
  | { readonly kind: 'reposition'; readonly radarId: string }
  | { readonly kind: 'plot_route' };

export interface RadarPatch {
  readonly label?: string;
  readonly position?: GeoPoint;
  readonly enabled?: boolean;
  readonly refRangeKm?: number;
  readonly mountHeightMeters?: number;
  readonly mountReference?: AltitudeReference;
  readonly mastExtended40V6M?: boolean;
  readonly sectorEnabled?: boolean;
  readonly sectorWidthDeg?: number;
  readonly sectorAzimuthDeg?: number;
}

export interface ScenarioState {
  readonly hotspot: HotspotPreset;
  readonly customTitle: string | null;
  readonly radars: readonly RadarSite[];
  readonly target: TargetProfile;
  readonly showBrochure: boolean;
  readonly terrain3d: boolean;
  readonly selectedRadarId: string | null;
  readonly interactionMode: MapInteractionMode;
  readonly stats: ViewshedStats | null;
  readonly statusText: string;
  readonly statusTone: 'neutral' | 'computing' | 'warning';
  readonly threatId: ThreatPresetId;
  readonly waypoints: readonly GeoPoint[];
  readonly pathAnalysis: PathAnalysisResult | null;
  readonly pathComputing: boolean;
  readonly playbackProgress: number; // [0, 1]
  readonly isPlaying: boolean;
  readonly playbackSpeed: PlaybackSpeed;
  readonly profileOpen: boolean;
  readonly defendedTargetId: string | null;
  readonly simConfig: MonteCarloConfig;
  readonly simResult: MonteCarloResult | null;
  readonly simRunning: boolean;
  readonly simProgressText: string | null;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function sanitizePosition(pos: GeoPoint): GeoPoint {
  const lat = clamp(pos.lat, MIN_LAT, MAX_LAT);
  const lngRaw = Number.isFinite(pos.lng) ? pos.lng : 0;
  const lng = ((((lngRaw + 180) % 360) + 360) % 360) - 180;
  return { lat, lng: lng === 0 ? 0 : lng };
}

export function instantiateHotspotRadars(hotspot: HotspotPreset): RadarSite[] {
  return hotspot.radars.map((radar, idx) => ({
    ...radar,
    id: `${hotspot.id}-site-${idx}`,
  }));
}

export function createInitialScenarioState(hotspot: HotspotPreset): ScenarioState {
  const radars = instantiateHotspotRadars(hotspot);
  return {
    hotspot,
    customTitle: null,
    radars,
    target: { ...hotspot.defaultTarget },
    showBrochure: true,
    terrain3d: false,
    selectedRadarId: radars[0]?.id ?? null,
    interactionMode: { kind: 'idle' },
    stats: null,
    statusText: 'DEM LOADING…',
    statusTone: 'computing',
    threatId: hotspot.defaultThreatId,
    waypoints: hotspot.sampleWaypoints.map((wp) => ({ ...wp })),
    pathAnalysis: null,
    pathComputing: false,
    playbackProgress: 0,
    isPlaying: false,
    playbackSpeed: 10,
    profileOpen: false,
    defendedTargetId: hotspot.id === 'ladakh' ? 'leh_afs' : null,
    simConfig: { ...DEFAULT_SIM_CONFIG },
    simResult: null,
    simRunning: false,
    simProgressText: null,
  };
}

export function createScenarioStateFromDecoded(decoded: DecodedScenario): ScenarioState {
  const hotspot = HOTSPOT_MAP[decoded.hotspotId];
  return {
    hotspot,
    customTitle: decoded.customTitle,
    radars: decoded.radars,
    target: decoded.target,
    showBrochure: decoded.showBrochure,
    terrain3d: decoded.camera.is3D,
    selectedRadarId: decoded.radars[0]?.id ?? null,
    interactionMode: { kind: 'idle' },
    stats: null,
    statusText: 'DEM LOADING…',
    statusTone: 'computing',
    threatId: decoded.threatId,
    waypoints: decoded.waypoints.map((wp) => ({ ...wp })),
    pathAnalysis: null,
    pathComputing: false,
    playbackProgress: 0,
    isPlaying: false,
    playbackSpeed: 10,
    profileOpen: false,
    defendedTargetId: decoded.hotspotId === 'ladakh' ? 'leh_afs' : null,
    simConfig: { ...DEFAULT_SIM_CONFIG },
    simResult: null,
    simRunning: false,
    simProgressText: null,
  };
}

/**
 * Pure, clamping radar editor update function handling S-400 40V6M mast toggle,
 * directional sector width/azimuth clamping, AWACS MSL range, and Custom Radar bounds.
 */
export function applyRadarPatch(radar: RadarSite, patch: RadarPatch): RadarSite {
  const preset = RADAR_PRESETS[radar.presetId];

  const label =
    patch.label !== undefined
      ? (patch.label.trim().slice(0, MAX_RADAR_LABEL_LEN) || preset.shortName)
      : radar.label;

  const position = patch.position ? sanitizePosition(patch.position) : radar.position;
  const enabled = patch.enabled ?? radar.enabled;

  let mountReference: AltitudeReference = radar.mountReference;
  let mountHeightMeters = radar.mountHeightMeters;
  let mastExtended40V6M = radar.mastExtended40V6M;

  if (radar.presetId === 'awacs') {
    mountReference = 'msl';
    mastExtended40V6M = false;
    const requested = patch.mountHeightMeters ?? mountHeightMeters;
    mountHeightMeters = Math.round(clamp(requested, MIN_AWACS_ALT_M, MAX_AWACS_ALT_M));
  } else if (radar.presetId === 's400') {
    mountReference = 'agl';
    if (patch.mastExtended40V6M !== undefined) {
      mastExtended40V6M = patch.mastExtended40V6M;
      mountHeightMeters = mastExtended40V6M ? S400_40V6M_MOUNT_M : S400_DEFAULT_MOUNT_M;
    } else if (patch.mountHeightMeters !== undefined) {
      mountHeightMeters = Math.round(clamp(patch.mountHeightMeters, MIN_CUSTOM_AGL_M, MAX_CUSTOM_AGL_M));
      mastExtended40V6M = mountHeightMeters >= S400_40V6M_MOUNT_M;
    }
  } else if (radar.presetId === 'custom') {
    mountReference = patch.mountReference ?? radar.mountReference;
    const rawMount = patch.mountHeightMeters ?? radar.mountHeightMeters;
    if (mountReference === 'msl') {
      const mslBase =
        patch.mountReference === 'msl' && patch.mountHeightMeters === undefined && rawMount < MIN_CUSTOM_MSL_M
          ? 6000
          : rawMount;
      mountHeightMeters = Math.round(clamp(mslBase, MIN_CUSTOM_MSL_M, MAX_CUSTOM_MSL_M));
    } else {
      const aglBase =
        patch.mountReference === 'agl' && patch.mountHeightMeters === undefined && rawMount > MAX_CUSTOM_AGL_M
          ? preset.defaultMountHeightMeters
          : rawMount;
      mountHeightMeters = Math.round(clamp(aglBase, MIN_CUSTOM_AGL_M, MAX_CUSTOM_AGL_M));
    }
    mastExtended40V6M = false;
  } else {
    mountReference = 'agl';
    mastExtended40V6M = false;
    if (patch.mountHeightMeters !== undefined) {
      mountHeightMeters = Math.round(clamp(patch.mountHeightMeters, MIN_CUSTOM_AGL_M, MAX_CUSTOM_AGL_M));
    }
  }

  let refRangeKm = radar.refRangeKm;
  let maxInstrumentalRangeKm = radar.maxInstrumentalRangeKm;
  if (radar.presetId === 'custom' && patch.refRangeKm !== undefined) {
    refRangeKm = Math.round(clamp(patch.refRangeKm, MIN_CUSTOM_RANGE_KM, MAX_CUSTOM_RANGE_KM));
    maxInstrumentalRangeKm = Math.max(refRangeKm, Math.min(500, Math.round(refRangeKm * 1.5)));
  }

  const sectorEnabled = patch.sectorEnabled ?? radar.sectorEnabled;
  let sectorWidthDeg = radar.sectorWidthDeg;
  if (sectorEnabled) {
    const requestedWidth =
      patch.sectorWidthDeg !== undefined
        ? patch.sectorWidthDeg
        : radar.sectorWidthDeg >= 360
          ? 120
          : radar.sectorWidthDeg;
    sectorWidthDeg = Math.round(clamp(requestedWidth, MIN_SECTOR_WIDTH_DEG, MAX_SECTOR_WIDTH_DEG));
  } else {
    sectorWidthDeg = 360;
  }

  const sectorAzimuthDeg = Math.round(
    normalizeAzimuth(patch.sectorAzimuthDeg ?? radar.sectorAzimuthDeg),
  ) % 360;

  return {
    ...radar,
    label,
    position,
    enabled,
    refRangeKm,
    maxInstrumentalRangeKm,
    mountHeightMeters,
    mountReference,
    mastExtended40V6M,
    sectorEnabled,
    sectorWidthDeg,
    sectorAzimuthDeg,
  };
}

let uniqueCounter = 1;

function nextUniqueLabel(radars: readonly RadarSite[], presetId: RadarPresetId): string {
  const base = RADAR_PRESETS[presetId].shortName;
  const existing = new Set(radars.map((r) => r.label.toLowerCase()));
  if (!existing.has(base.toLowerCase())) {
    return base;
  }
  let idx = 2;
  while (existing.has(`${base} #${idx}`.toLowerCase())) {
    idx += 1;
  }
  return `${base} #${idx}`;
}

export function addRadarToState(
  state: ScenarioState,
  presetId: RadarPresetId,
  position: GeoPoint,
  customId?: string,
): ScenarioState {
  if (state.radars.length >= MAX_RADARS) {
    return {
      ...state,
      interactionMode: { kind: 'idle' },
      statusText: `MAX ${MAX_RADARS} SITES`,
      statusTone: 'warning',
    };
  }

  const safePos = sanitizePosition(position);
  const id = customId ?? `${state.hotspot.id}-${presetId}-${Date.now().toString(36)}-${uniqueCounter++}`;
  const label = nextUniqueLabel(state.radars, presetId);
  const newRadar = createRadarFromPreset(presetId, safePos, id, { label });

  return {
    ...state,
    radars: [...state.radars, newRadar],
    selectedRadarId: newRadar.id,
    interactionMode: { kind: 'idle' },
  };
}

export function updateRadarInState(
  state: ScenarioState,
  radarId: string,
  patch: RadarPatch,
): ScenarioState {
  let changed = false;
  const nextRadars = state.radars.map((radar) => {
    if (radar.id !== radarId) {
      return radar;
    }
    changed = true;
    return applyRadarPatch(radar, patch);
  });

  if (!changed) {
    return state;
  }

  return {
    ...state,
    radars: nextRadars,
  };
}

export function deleteRadarFromState(state: ScenarioState, radarId: string): ScenarioState {
  const nextRadars = state.radars.filter((radar) => radar.id !== radarId);
  if (nextRadars.length === state.radars.length) {
    return state;
  }

  const nextSelectedId =
    state.selectedRadarId === radarId ? (nextRadars[0]?.id ?? null) : state.selectedRadarId;
  const nextMode: MapInteractionMode =
    state.interactionMode.kind === 'reposition' && state.interactionMode.radarId === radarId
      ? { kind: 'idle' }
      : state.interactionMode;

  return {
    ...state,
    radars: nextRadars,
    selectedRadarId: nextSelectedId,
    interactionMode: nextMode,
  };
}

export function switchTargetToAgl(state: ScenarioState): ScenarioState {
  if (state.target.altitudeReference === 'agl') {
    return state;
  }
  return {
    ...state,
    target: {
      ...state.target,
      altitudeReference: 'agl',
    },
  };
}

/**
 * Selects a Threat preset and synchronizes Target RCS/altitude so the map viewshed
 * and attack route share the exact same physical parameters.
 */
export function selectThreatPresetInState(
  state: ScenarioState,
  threatId: ThreatPresetId,
): ScenarioState {
  const threat = THREAT_PRESETS[threatId];
  return {
    ...state,
    threatId,
    target: {
      altitudeMeters: threat.defaultAltitudeMeters,
      altitudeReference: threat.defaultAltitudeReference,
      rcsM2: threat.defaultRcsM2,
      rcsPresetId: threatId,
    },
    playbackProgress: 0,
    isPlaying: false,
  };
}

export function addWaypointToState(state: ScenarioState, position: GeoPoint): ScenarioState {
  if (state.waypoints.length >= MAX_WAYPOINTS) {
    return state;
  }
  return {
    ...state,
    waypoints: [...state.waypoints, sanitizePosition(position)],
    playbackProgress: 0,
    isPlaying: false,
  };
}

export function undoWaypointInState(state: ScenarioState): ScenarioState {
  if (state.waypoints.length === 0) {
    return state;
  }
  const nextWaypoints = state.waypoints.slice(0, -1);
  return {
    ...state,
    waypoints: nextWaypoints,
    pathAnalysis: nextWaypoints.length < 2 ? null : state.pathAnalysis,
    playbackProgress: 0,
    isPlaying: false,
  };
}

export function clearWaypointsInState(state: ScenarioState): ScenarioState {
  return {
    ...state,
    waypoints: [],
    pathAnalysis: null,
    pathComputing: false,
    playbackProgress: 0,
    isPlaying: false,
  };
}

export function resetWaypointsToHotspotDefault(state: ScenarioState): ScenarioState {
  return {
    ...state,
    waypoints: state.hotspot.sampleWaypoints.map((wp) => ({ ...wp })),
    playbackProgress: 0,
    isPlaying: false,
    simResult: null,
  };
}

export function selectDefendedTargetInState(
  state: ScenarioState,
  targetId: string | null,
): ScenarioState {
  const safeId = targetId && targetId in DEFENDED_TARGET_MAP ? targetId : null;
  return {
    ...state,
    defendedTargetId: safeId,
    simResult: null,
  };
}

export function updateSimConfigInState(
  state: ScenarioState,
  patch: Partial<MonteCarloConfig>,
): ScenarioState {
  const prev = state.simConfig;
  const trials = patch.trials ?? prev.trials;
  const seed =
    patch.seed !== undefined && Number.isFinite(patch.seed)
      ? Math.abs(Math.floor(patch.seed)) >>> 0
      : prev.seed;
  const raidSize = Math.round(clamp(patch.raidSize ?? prev.raidSize, 1, 24));
  const decoyCount = Math.round(clamp(patch.decoyCount ?? prev.decoyCount, 0, 12));
  const staggerIntervalSec = Math.round(
    clamp(patch.staggerIntervalSec ?? prev.staggerIntervalSec, 2, 60),
  );

  return {
    ...state,
    simConfig: {
      trials,
      seed,
      raidSize,
      decoyCount,
      arrivalMode: patch.arrivalMode ?? prev.arrivalMode,
      staggerIntervalSec,
      doctrine: patch.doctrine ?? prev.doctrine,
      enforceKeepOut: patch.enforceKeepOut ?? prev.enforceKeepOut,
    },
  };
}

/**
 * Checks whether at least one enabled ground SAM battery sits within `maxDistKm`
 * (default 350 km) of the given defended asset position.
 */
export function hasNearbyGroundSam(
  radars: readonly RadarSite[],
  targetPosition: GeoPoint,
  maxDistKm: number = QUICK_DEFENSE_RADIUS_KM,
): boolean {
  const maxDistM = maxDistKm * 1000;
  for (const radar of radars) {
    if (!radar.enabled) continue;
    if (RADAR_PRESETS[radar.presetId].category === 'airborne' || radar.missileSpeedMps <= 0) {
      continue;
    }
    if (haversineDistanceMeters(radar.position, targetPosition) <= maxDistM) {
      return true;
    }
  }
  return false;
}

/**
 * Quick-deploys a realistic 2-layer ground SAM defense (1 S-400 + 1 Akash-NG)
 * positioned around `target` facing the nearest opposing launch origin.
 */
export function quickDeployDefenseForTarget(
  state: ScenarioState,
  target: DefendedTarget,
): ScenarioState {
  const origin = findNearestOpposingOrigin(target);
  const threatBearing = initialBearingDeg(target.position, origin.position);

  const s400Pos = sanitizePosition(destinationPoint(target.position, threatBearing, 12_000));
  const akashPos = sanitizePosition(
    destinationPoint(target.position, (threatBearing + 75) % 360, 6_000),
  );

  // If near MAX_RADARS capacity, trim farthest sites beyond 350 km to make room cleanly.
  let baseRadars = [...state.radars];
  while (baseRadars.length > MAX_RADARS - 2) {
    let farthestIdx = -1;
    let farthestDist = -1;
    for (let i = 0; i < baseRadars.length; i++) {
      const r = baseRadars[i];
      if (!r) continue;
      const d = haversineDistanceMeters(r.position, target.position);
      if (d > farthestDist) {
        farthestDist = d;
        farthestIdx = i;
      }
    }
    if (farthestIdx >= 0) {
      baseRadars.splice(farthestIdx, 1);
    } else {
      break;
    }
  }

  const shortTarget = target.name.replace(/\s+(AFS|Air Command|Rail-Road Bridge)$/i, '').slice(0, 18);
  const s400Id = `qd-${target.id}-s400-${Date.now().toString(36)}-${uniqueCounter++}`;
  const akashId = `qd-${target.id}-akash-${Date.now().toString(36)}-${uniqueCounter++}`;

  const s400Site = createRadarFromPreset('s400', s400Pos, s400Id, {
    label: `S-400 ${shortTarget}`.slice(0, MAX_RADAR_LABEL_LEN),
    sectorAzimuthDeg: Math.round(threatBearing) % 360,
  });
  const akashSite = createRadarFromPreset('akash_ng', akashPos, akashId, {
    label: `Akash-NG ${shortTarget}`.slice(0, MAX_RADAR_LABEL_LEN),
    sectorAzimuthDeg: Math.round(threatBearing) % 360,
  });

  return {
    ...state,
    radars: [...baseRadars, s400Site, akashSite],
    selectedRadarId: s400Site.id,
    interactionMode: { kind: 'idle' },
    simResult: null,
  };
}

export type StateListener = (state: ScenarioState) => void;

export class ScenarioStore {
  private state: ScenarioState;
  private readonly listeners = new Set<StateListener>();

  constructor(initialState: ScenarioState) {
    this.state = initialState;
  }

  getState(): ScenarioState {
    return this.state;
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setState(next: ScenarioState): void {
    this.state = next;
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  patchState(partial: Partial<ScenarioState>): void {
    this.setState({ ...this.state, ...partial });
  }
}
