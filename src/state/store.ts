import {
  buildAttackRouteToTarget,
  createRadarFromPreset,
  DEFENDED_TARGET_MAP,
  DEFENSE_TEMPLATES,
  findNearestOpposingOrigin,
  getDefaultDefenseTemplateForFaction,
  getFullSpectrumDefenseForTarget,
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
  DEFAULT_SOJ_ALTITUDE_MSL,
  DEFAULT_SOJ_BEAMWIDTH_DEG,
  DEFAULT_SOJ_POWER_KW,
  MAX_SOJ_POWER_KW,
  MIN_SOJ_POWER_KW,
} from '../physics/ewMath';
import {
  getDefaultOptimizerPresetForFaction,
  isPresetAllowedForFaction,
  isRadarCompatibleWithFaction,
} from '../physics/factions';
import {
  destinationPoint,
  haversineDistanceMeters,
  initialBearingDeg,
} from '../physics/radarMath';
import {
  DEFAULT_SALVO_CONFIG,
  MAX_SALVO_DECOYS,
  MAX_SALVO_PAYLOADS,
} from '../physics/salvoPlayback';
import {
  DEFAULT_SWEEP_TRIALS_PER_POINT,
  MAX_SWEEP_TRIALS_PER_POINT,
  MIN_SWEEP_TRIALS_PER_POINT,
} from '../physics/sensitivitySweep';
import type {
  AbComparisonBaseline,
  AltitudeReference,
  AtmospherePreset,
  AttackAxis,
  DecodedScenario,
  DefendedTarget,
  DefenseTemplateId,
  EmconMode,
  GeoPoint,
  HotspotPreset,
  KeepOutMode,
  MapDisplayMode,
  MonteCarloConfig,
  MonteCarloResult,
  OperatorFaction,
  OptimizedSiteCandidate,
  PathAnalysisResult,
  RadarPresetId,
  RadarSite,
  SalvoPlaybackConfig,
  SalvoPlaybackResult,
  SensitivitySweepAxis,
  SensitivitySweepResult,
  SiteOptimizerResult,
  StandoffJammer,
  TargetProfile,
  ThreatPresetId,
  ViewMode,
  ViewshedStats,
  VulnerabilityRoseResult,
} from '../types';

export const MAX_RADARS = 12;
export const MAX_WAYPOINTS = 16;
export const MAX_ATTACK_AXES = 4;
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
  keepOutMode: 'threat_aware',
  networkedIaccs: false,
  seadArmCount: 0,
  totWindowSec: 10,
};

export type PlaybackSpeed = 1 | 10 | 30;

export type MapInteractionMode =
  | { readonly kind: 'idle' }
  | { readonly kind: 'place_new'; readonly presetId: RadarPresetId }
  | { readonly kind: 'reposition'; readonly radarId: string }
  | { readonly kind: 'plot_route' };

export interface RadarPatch {
  readonly presetId?: RadarPresetId;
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
  readonly emconMode?: EmconMode;
}

export interface ScenarioState {
  readonly hotspot: HotspotPreset;
  readonly customTitle: string | null;
  readonly radars: readonly RadarSite[];
  readonly target: TargetProfile;
  readonly showBrochure: boolean;
  readonly terrain3d: boolean;
  readonly viewMode: ViewMode;
  readonly mapDisplayMode: MapDisplayMode;
  readonly networkedIaccs: boolean;
  readonly atmosphere: AtmospherePreset;
  readonly standoffJammer: StandoffJammer;
  readonly selfProtectionJamming: boolean;
  readonly defenseTemplate: DefenseTemplateId;
  readonly sandboxUnlockFactions: boolean;
  readonly selectedRadarId: string | null;
  readonly interactionMode: MapInteractionMode;
  readonly stats: ViewshedStats | null;
  readonly statusText: string;
  readonly statusTone: 'neutral' | 'computing' | 'warning';
  readonly threatId: ThreatPresetId;
  readonly waypoints: readonly GeoPoint[];
  readonly attackAxes: readonly AttackAxis[];
  readonly activeAxisId: string;
  readonly pathAnalysis: PathAnalysisResult | null;
  readonly pathComputing: boolean;
  readonly salvoConfig: SalvoPlaybackConfig;
  readonly salvoResult: SalvoPlaybackResult | null;
  readonly salvoComputing: boolean;
  readonly playbackProgress: number; // [0, 1]
  readonly isPlaying: boolean;
  readonly playbackSpeed: PlaybackSpeed;
  readonly profileOpen: boolean;
  readonly defendedTargetId: string | null;
  readonly simConfig: MonteCarloConfig;
  readonly simResult: MonteCarloResult | null;
  readonly simStale: boolean;
  readonly simRunning: boolean;
  readonly simProgressText: string | null;
  readonly roseCorridorKm: number;
  readonly roseResult: VulnerabilityRoseResult | null;
  readonly roseStale: boolean;
  readonly roseRunning: boolean;
  readonly roseProgressText: string | null;
  readonly optimizerPresetId: RadarPresetId;
  readonly optimizerMinRadiusKm: number;
  readonly optimizerMaxRadiusKm: number;
  readonly optimizerResult: SiteOptimizerResult | null;
  readonly optimizerRunning: boolean;
  readonly optimizerProgressText: string | null;
  readonly sweepAxis: SensitivitySweepAxis;
  readonly sweepTrialsPerPoint: number;
  readonly sweepResult: SensitivitySweepResult | null;
  readonly sweepStale: boolean;
  readonly sweepRunning: boolean;
  readonly sweepProgressText: string | null;
  readonly abBaseline: AbComparisonBaseline | null;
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

export function createDefaultStandoffJammer(hotspot: HotspotPreset): StandoffJammer {
  const center: GeoPoint = {
    lat: hotspot.camera.center[1],
    lng: hotspot.camera.center[0],
  };
  const anchor = hotspot.sampleWaypoints[hotspot.sampleWaypoints.length - 1] ?? center;
  const start = hotspot.sampleWaypoints[0];
  const inboundBrg = start ? initialBearingDeg(anchor, start) : 60;
  const pos = sanitizePosition(destinationPoint(anchor, inboundBrg, 130_000));
  const az = Math.round(initialBearingDeg(pos, anchor)) % 360;
  return {
    enabled: false,
    position: pos,
    altitudeMsl: DEFAULT_SOJ_ALTITUDE_MSL,
    jamPowerKw: DEFAULT_SOJ_POWER_KW,
    azimuthDeg: az,
    beamWidthDeg: DEFAULT_SOJ_BEAMWIDTH_DEG,
  };
}

export function createInitialScenarioState(
  hotspot: HotspotPreset,
  viewMode: ViewMode = 'tactical',
): ScenarioState {
  const radars = instantiateHotspotRadars(hotspot);
  const defaultTargetId =
    hotspot.defaultDefendedTargetId ?? (hotspot.id === 'ladakh' ? 'leh_afs' : null);
  const faction = hotspot.defenderFaction;
  return {
    hotspot,
    customTitle: null,
    radars,
    target: { ...hotspot.defaultTarget },
    showBrochure: true,
    terrain3d: false,
    viewMode,
    mapDisplayMode: 'full',
    networkedIaccs: false,
    atmosphere: hotspot.defaultAtmosphere ?? 'standard',
    standoffJammer: createDefaultStandoffJammer(hotspot),
    selfProtectionJamming: false,
    defenseTemplate: getDefaultDefenseTemplateForFaction(faction),
    sandboxUnlockFactions: false,
    selectedRadarId: radars[0]?.id ?? null,
    interactionMode: { kind: 'idle' },
    stats: null,
    statusText: viewMode === 'strategic_overview' ? 'THEATER OVERVIEW' : 'DEM LOADING…',
    statusTone: viewMode === 'strategic_overview' ? 'neutral' : 'computing',
    threatId: hotspot.defaultThreatId,
    waypoints: hotspot.sampleWaypoints.map((wp) => ({ ...wp })),
    attackAxes: [
      {
        id: 'axis-1',
        label: 'Axis 1',
        waypoints: hotspot.sampleWaypoints.map((wp) => ({ ...wp })),
      },
    ],
    activeAxisId: 'axis-1',
    pathAnalysis: null,
    pathComputing: false,
    salvoConfig: { ...DEFAULT_SALVO_CONFIG },
    salvoResult: null,
    salvoComputing: false,
    playbackProgress: 0,
    isPlaying: false,
    playbackSpeed: 10,
    profileOpen: false,
    defendedTargetId: defaultTargetId,
    simConfig: { ...DEFAULT_SIM_CONFIG },
    simResult: null,
    simStale: false,
    simRunning: false,
    simProgressText: null,
    roseCorridorKm: 160,
    roseResult: null,
    roseStale: false,
    roseRunning: false,
    roseProgressText: null,
    optimizerPresetId: getDefaultOptimizerPresetForFaction(faction),
    optimizerMinRadiusKm: 10,
    optimizerMaxRadiusKm: 45,
    optimizerResult: null,
    optimizerRunning: false,
    optimizerProgressText: null,
    sweepAxis: 'salvo',
    sweepTrialsPerPoint: DEFAULT_SWEEP_TRIALS_PER_POINT,
    sweepResult: null,
    sweepStale: false,
    sweepRunning: false,
    sweepProgressText: null,
    abBaseline: null,
  };
}

export function createScenarioStateFromDecoded(decoded: DecodedScenario): ScenarioState {
  const hotspot = HOTSPOT_MAP[decoded.hotspotId];
  const faction = hotspot.defenderFaction;
  return {
    hotspot,
    customTitle: decoded.customTitle,
    radars: decoded.radars,
    target: decoded.target,
    showBrochure: decoded.showBrochure,
    terrain3d: decoded.camera.is3D,
    viewMode: 'tactical',
    mapDisplayMode: 'full',
    networkedIaccs: decoded.networkedIaccs,
    atmosphere: decoded.atmosphere,
    standoffJammer: decoded.standoffJammer ?? createDefaultStandoffJammer(hotspot),
    selfProtectionJamming: decoded.selfProtectionJamming,
    defenseTemplate: getDefaultDefenseTemplateForFaction(faction),
    sandboxUnlockFactions: decoded.sandboxUnlockFactions,
    selectedRadarId: decoded.radars[0]?.id ?? null,
    interactionMode: { kind: 'idle' },
    stats: null,
    statusText: 'DEM LOADING…',
    statusTone: 'computing',
    threatId: decoded.threatId,
    waypoints: decoded.waypoints.map((wp) => ({ ...wp })),
    attackAxes: [
      {
        id: 'axis-1',
        label: 'Axis 1',
        waypoints: decoded.waypoints.map((wp) => ({ ...wp })),
      },
      ...decoded.secondaryAxes.slice(0, MAX_ATTACK_AXES - 1).map((ax, i) => ({
        id: `axis-${i + 2}`,
        label: ax.label || `Axis ${i + 2}`,
        waypoints: ax.waypoints.map((wp) => ({ ...wp })),
      })),
    ],
    activeAxisId: 'axis-1',
    pathAnalysis: null,
    pathComputing: false,
    salvoConfig: { ...DEFAULT_SALVO_CONFIG },
    salvoResult: null,
    salvoComputing: false,
    playbackProgress: 0,
    isPlaying: false,
    playbackSpeed: 10,
    profileOpen: false,
    defendedTargetId: decoded.hotspotId === 'ladakh' ? 'leh_afs' : null,
    simConfig: {
      ...DEFAULT_SIM_CONFIG,
      networkedIaccs: decoded.networkedIaccs,
      seadArmCount: decoded.seadArmCount,
      totWindowSec: decoded.totWindowSec,
    },
    simResult: null,
    simStale: false,
    simRunning: false,
    simProgressText: null,
    roseCorridorKm: 160,
    roseResult: null,
    roseStale: false,
    roseRunning: false,
    roseProgressText: null,
    optimizerPresetId: 'qrsam',
    optimizerMinRadiusKm: 10,
    optimizerMaxRadiusKm: 45,
    optimizerResult: null,
    optimizerRunning: false,
    optimizerProgressText: null,
    sweepAxis: 'salvo',
    sweepTrialsPerPoint: DEFAULT_SWEEP_TRIALS_PER_POINT,
    sweepResult: null,
    sweepStale: false,
    sweepRunning: false,
    sweepProgressText: null,
    abBaseline: null,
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
  let engagementRangeKm = radar.engagementRangeKm;
  let maxInstrumentalRangeKm = radar.maxInstrumentalRangeKm;
  if (radar.presetId === 'custom' && patch.refRangeKm !== undefined) {
    refRangeKm = Math.round(clamp(patch.refRangeKm, MIN_CUSTOM_RANGE_KM, MAX_CUSTOM_RANGE_KM));
    engagementRangeKm = refRangeKm;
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

  const isSensorOnly = preset.category === 'airborne' || preset.category === 'ewr';
  const emconMode: EmconMode = isSensorOnly
    ? 'always_on'
    : (patch.emconMode ?? radar.emconMode);

  return {
    ...radar,
    label,
    position,
    enabled,
    refRangeKm,
    engagementRangeKm,
    maxInstrumentalRangeKm,
    mountHeightMeters,
    mountReference,
    mastExtended40V6M,
    sectorEnabled,
    sectorWidthDeg,
    sectorAzimuthDeg,
    emconMode,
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

/**
 * Stale-analysis guardrail: marks any displayed 360° Vulnerability Rose and Monte Carlo
 * results as outdated and clears optimizer candidate pins whenever scenario geometry changes.
 */
export function invalidateRoseAndOptimizer(state: ScenarioState): ScenarioState {
  if (
    !state.roseResult &&
    !state.optimizerResult &&
    !state.roseStale &&
    !state.simResult &&
    !state.simStale &&
    !state.sweepResult &&
    !state.sweepStale
  ) {
    return state;
  }
  return {
    ...state,
    roseStale: state.roseResult !== null,
    simStale: state.simResult !== null,
    sweepStale: state.sweepResult !== null,
    optimizerResult: null,
  };
}

/**
 * Pure selector resolving the active defending operator faction from the selected
 * Defended Target (when set) or falling back to the active Hotspot theater.
 */
export function getActiveDefenderFaction(state: ScenarioState): OperatorFaction {
  if (state.defendedTargetId) {
    const target = DEFENDED_TARGET_MAP[state.defendedTargetId];
    if (target) {
      return target.defenderFaction;
    }
  }
  return state.hotspot.defenderFaction;
}

export function toggleSandboxUnlockFactionsInState(
  state: ScenarioState,
  enabled?: boolean,
): ScenarioState {
  const nextVal = enabled ?? !state.sandboxUnlockFactions;
  if (nextVal === state.sandboxUnlockFactions) {
    return state;
  }
  return {
    ...state,
    sandboxUnlockFactions: nextVal,
  };
}

export function addRadarToState(
  state: ScenarioState,
  presetId: RadarPresetId,
  position: GeoPoint,
  customId?: string,
): ScenarioState {
  const defenderFaction = getActiveDefenderFaction(state);
  if (!isPresetAllowedForFaction(presetId, defenderFaction, state.sandboxUnlockFactions)) {
    return {
      ...state,
      interactionMode: { kind: 'idle' },
    };
  }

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

  return invalidateRoseAndOptimizer({
    ...state,
    radars: [...state.radars, newRadar],
    selectedRadarId: newRadar.id,
    interactionMode: { kind: 'idle' },
  });
}

export function updateRadarInState(
  state: ScenarioState,
  radarId: string,
  patch: RadarPatch,
): ScenarioState {
  const defenderFaction = getActiveDefenderFaction(state);
  let changed = false;
  const nextRadars = state.radars.map((radar) => {
    if (radar.id !== radarId) {
      return radar;
    }
    // Enforce faction lock on preset changes
    if (
      patch.presetId !== undefined &&
      patch.presetId !== radar.presetId &&
      !isPresetAllowedForFaction(patch.presetId, defenderFaction, state.sandboxUnlockFactions)
    ) {
      return radar;
    }
    // Enforce faction lock when attempting to re-enable a disabled out-of-faction site
    const effectivePresetId = patch.presetId ?? radar.presetId;
    if (
      patch.enabled === true &&
      !radar.enabled &&
      !isPresetAllowedForFaction(effectivePresetId, defenderFaction, state.sandboxUnlockFactions)
    ) {
      return radar;
    }

    changed = true;
    if (patch.presetId !== undefined && patch.presetId !== radar.presetId) {
      const rebuilt = createRadarFromPreset(patch.presetId, radar.position, radar.id, {
        label: patch.label ?? RADAR_PRESETS[patch.presetId].shortName,
        enabled: patch.enabled ?? radar.enabled,
      });
      return applyRadarPatch(rebuilt, patch);
    }
    return applyRadarPatch(radar, patch);
  });

  if (!changed) {
    return state;
  }

  // Label-only edits do not alter radar geometry, viewshed, rose, or simulation physics.
  const keys = Object.keys(patch) as (keyof RadarPatch)[];
  const labelOnly = keys.length > 0 && keys.every((k) => k === 'label');
  if (labelOnly) {
    return {
      ...state,
      radars: nextRadars,
    };
  }

  return invalidateRoseAndOptimizer({
    ...state,
    radars: nextRadars,
  });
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

  return invalidateRoseAndOptimizer({
    ...state,
    radars: nextRadars,
    selectedRadarId: nextSelectedId,
    interactionMode: nextMode,
  });
}

export function switchTargetToAgl(state: ScenarioState): ScenarioState {
  if (state.target.altitudeReference === 'agl') {
    return state;
  }
  return invalidateRoseAndOptimizer({
    ...state,
    target: {
      ...state.target,
      altitudeReference: 'agl',
    },
  });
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
  return invalidateRoseAndOptimizer({
    ...state,
    threatId,
    target: {
      altitudeMeters: threat.defaultAltitudeMeters,
      altitudeReference: threat.defaultAltitudeReference,
      rcsM2: threat.defaultRcsM2,
      rcsPresetId: threat.defaultRcsPresetId,
    },
    playbackProgress: 0,
    isPlaying: false,
  });
}

/**
 * Pure selector returning waypoints for the currently selected attack axis (for map editing,
 * ANALYZE_PATH, and 2D Profile inspection). Falls back to Axis 1 (`state.waypoints`).
 */
export function getActiveAxisWaypoints(state: ScenarioState): readonly GeoPoint[] {
  const active = state.attackAxes.find((a) => a.id === state.activeAxisId);
  return active ? active.waypoints : state.waypoints;
}

/**
 * Pure selector returning valid secondary axes (`Axis 2..4` with >= 2 waypoints).
 */
export function getSecondaryAttackAxes(state: ScenarioState): readonly AttackAxis[] {
  return state.attackAxes.slice(1).filter((a) => a.waypoints.length >= 2);
}

function updateActiveAxisWaypoints(
  state: ScenarioState,
  updater: (current: readonly GeoPoint[]) => readonly GeoPoint[],
): { readonly attackAxes: readonly AttackAxis[]; readonly waypoints: readonly GeoPoint[] } {
  const axes =
    state.attackAxes.length > 0
      ? state.attackAxes
      : [{ id: 'axis-1', label: 'Axis 1', waypoints: state.waypoints }];
  const targetId = axes.some((a) => a.id === state.activeAxisId) ? state.activeAxisId : axes[0]!.id;
  const nextAxes = axes.map((ax) =>
    ax.id === targetId ? { ...ax, waypoints: updater(ax.waypoints) } : ax,
  );
  return {
    attackAxes: nextAxes,
    waypoints: nextAxes[0]?.waypoints ?? [],
  };
}

export function setPrimaryWaypointsInState(
  state: ScenarioState,
  waypoints: readonly GeoPoint[],
): ScenarioState {
  const clean = waypoints.slice(0, MAX_WAYPOINTS).map((wp) => sanitizePosition(wp));
  const axes =
    state.attackAxes.length > 0
      ? state.attackAxes.map((ax, idx) => (idx === 0 ? { ...ax, waypoints: clean } : ax))
      : [{ id: 'axis-1', label: 'Axis 1', waypoints: clean }];
  return {
    ...state,
    waypoints: clean,
    attackAxes: axes,
    activeAxisId: 'axis-1',
    playbackProgress: 0,
    isPlaying: false,
    simResult: null,
    simStale: false,
    sweepStale: state.sweepResult !== null,
  };
}

export function selectAttackAxisInState(state: ScenarioState, axisId: string): ScenarioState {
  if (state.activeAxisId === axisId) return state;
  if (!state.attackAxes.some((a) => a.id === axisId)) return state;
  return {
    ...state,
    activeAxisId: axisId,
    playbackProgress: 0,
    isPlaying: false,
  };
}

export function addAttackAxisInState(state: ScenarioState): ScenarioState {
  if (state.attackAxes.length >= MAX_ATTACK_AXES) {
    return state;
  }
  const nextNum = state.attackAxes.length + 1;
  const newId = `axis-${nextNum}`;
  const nextAxes: readonly AttackAxis[] = [
    ...state.attackAxes,
    { id: newId, label: `Axis ${nextNum}`, waypoints: [] },
  ];
  return {
    ...state,
    attackAxes: nextAxes,
    activeAxisId: newId,
    interactionMode: { kind: 'plot_route' },
    playbackProgress: 0,
    isPlaying: false,
    simStale: state.simResult !== null,
    sweepStale: state.sweepResult !== null,
  };
}

export function removeAttackAxisInState(state: ScenarioState, axisId: string): ScenarioState {
  if (axisId === 'axis-1' || state.attackAxes.length <= 1) {
    return state;
  }
  const remaining = state.attackAxes
    .filter((a) => a.id !== axisId)
    .map((ax, idx) => ({
      ...ax,
      id: `axis-${idx + 1}`,
      label: idx === 0 ? 'Axis 1' : ax.label.startsWith('Axis ') ? `Axis ${idx + 1}` : ax.label,
    }));
  const nextActiveId = remaining.some((a) => a.id === state.activeAxisId)
    ? state.activeAxisId
    : 'axis-1';
  return {
    ...state,
    attackAxes: remaining,
    waypoints: remaining[0]?.waypoints ?? [],
    activeAxisId: nextActiveId,
    playbackProgress: 0,
    isPlaying: false,
    simStale: state.simResult !== null,
    sweepStale: state.sweepResult !== null,
  };
}

/**
 * Generates a 2-Axis (180° opposite) or 3-Axis (120° converging) coordinated pincer raid
 * around the active Defended Target (or Axis 1 endpoint), keeping an existing Axis 1 intact
 * when already plotted.
 */
export function applyQuickPincerInState(
  state: ScenarioState,
  axisCount: 2 | 3,
): ScenarioState {
  const defTarget = state.defendedTargetId
    ? (DEFENDED_TARGET_MAP[state.defendedTargetId] ?? null)
    : null;
  const existingAx1 = state.attackAxes[0]?.waypoints ?? state.waypoints;
  const targetPos: GeoPoint =
    defTarget?.position ??
    existingAx1[existingAx1.length - 1] ?? {
      lat: state.hotspot.camera.center[1],
      lng: state.hotspot.camera.center[0],
    };

  const corridorM = 180_000;
  const buildCorridor = (inboundAzDeg: number): readonly GeoPoint[] => {
    const start = sanitizePosition(destinationPoint(targetPos, inboundAzDeg, corridorM));
    const mid = sanitizePosition(destinationPoint(targetPos, inboundAzDeg, corridorM * 0.5));
    return [start, mid, targetPos];
  };

  let ax1Waypoints: readonly GeoPoint[];
  let primaryBearingDeg: number;
  if (existingAx1.length >= 2 && existingAx1[0]) {
    ax1Waypoints = existingAx1;
    primaryBearingDeg = initialBearingDeg(targetPos, existingAx1[0]);
  } else {
    const origin = defTarget ? findNearestOpposingOrigin(defTarget) : null;
    primaryBearingDeg = origin ? initialBearingDeg(targetPos, origin.position) : 45;
    ax1Waypoints = buildCorridor(primaryBearingDeg);
  }

  const offsets = axisCount === 2 ? [180] : [120, 240];
  const axes: AttackAxis[] = [
    { id: 'axis-1', label: 'Axis 1', waypoints: ax1Waypoints },
    ...offsets.map((off, idx) => {
      const brg = Math.round(((primaryBearingDeg + off) % 360 + 360) % 360);
      return {
        id: `axis-${idx + 2}`,
        label: `Axis ${idx + 2} (${String(brg).padStart(3, '0')}°)`,
        waypoints: buildCorridor(brg),
      };
    }),
  ];

  const minRaidSize = Math.max(state.simConfig.raidSize, axisCount * 2);
  return {
    ...state,
    waypoints: ax1Waypoints,
    attackAxes: axes,
    activeAxisId: 'axis-1',
    playbackProgress: 0,
    isPlaying: false,
    simConfig: {
      ...state.simConfig,
      raidSize: Math.min(24, minRaidSize),
    },
    simStale: state.simResult !== null,
    sweepStale: state.sweepResult !== null,
  };
}

export function addWaypointToState(state: ScenarioState, position: GeoPoint): ScenarioState {
  const activeWps = getActiveAxisWaypoints(state);
  if (activeWps.length >= MAX_WAYPOINTS) {
    return state;
  }
  const { attackAxes, waypoints } = updateActiveAxisWaypoints(state, (cur) => [
    ...cur,
    sanitizePosition(position),
  ]);
  return {
    ...state,
    waypoints,
    attackAxes,
    playbackProgress: 0,
    isPlaying: false,
    simStale: state.simResult !== null,
    sweepStale: state.sweepResult !== null,
  };
}

export function undoWaypointInState(state: ScenarioState): ScenarioState {
  const activeWps = getActiveAxisWaypoints(state);
  if (activeWps.length === 0) {
    return state;
  }
  const { attackAxes, waypoints } = updateActiveAxisWaypoints(state, (cur) => cur.slice(0, -1));
  const nextActiveWps =
    attackAxes.find((a) => a.id === state.activeAxisId)?.waypoints ?? waypoints;
  return {
    ...state,
    waypoints,
    attackAxes,
    pathAnalysis: nextActiveWps.length < 2 ? null : state.pathAnalysis,
    playbackProgress: 0,
    isPlaying: false,
    simStale: state.simResult !== null,
    sweepResult: waypoints.length < 2 ? null : state.sweepResult,
    sweepStale: waypoints.length >= 2 && state.sweepResult !== null,
  };
}

export function clearWaypointsInState(state: ScenarioState): ScenarioState {
  const { attackAxes, waypoints } = updateActiveAxisWaypoints(state, () => []);
  return {
    ...state,
    waypoints,
    attackAxes,
    pathAnalysis: null,
    pathComputing: false,
    playbackProgress: 0,
    isPlaying: false,
    simStale: state.simResult !== null,
    sweepResult: waypoints.length < 2 ? null : state.sweepResult,
    sweepStale: waypoints.length >= 2 && state.sweepResult !== null,
  };
}

export function resetWaypointsToHotspotDefault(state: ScenarioState): ScenarioState {
  const defWps = state.hotspot.sampleWaypoints.map((wp) => ({ ...wp }));
  return {
    ...state,
    waypoints: defWps,
    attackAxes: [{ id: 'axis-1', label: 'Axis 1', waypoints: defWps }],
    activeAxisId: 'axis-1',
    playbackProgress: 0,
    isPlaying: false,
    simResult: null,
    simStale: false,
    sweepResult: null,
    sweepStale: false,
  };
}

export function selectDefendedTargetInState(
  state: ScenarioState,
  targetId: string | null,
): ScenarioState {
  const safeId = targetId && targetId in DEFENDED_TARGET_MAP ? targetId : null;
  const prevFaction = getActiveDefenderFaction(state);
  const nextTarget = safeId ? (DEFENDED_TARGET_MAP[safeId] ?? null) : null;
  const nextFaction = nextTarget ? nextTarget.defenderFaction : state.hotspot.defenderFaction;
  const factionChanged = nextFaction !== prevFaction;

  // When crossing defender factions with Sandbox Unlock OFF, disable incompatible SAMs
  // so out-of-faction arsenals never bleed across borders.
  const nextRadars =
    factionChanged && !state.sandboxUnlockFactions
      ? state.radars.map((radar) =>
          radar.enabled && !isRadarCompatibleWithFaction(radar, nextFaction)
            ? { ...radar, enabled: false }
            : radar,
        )
      : state.radars;

  const nextDefenseTemplate =
    DEFENSE_TEMPLATES[state.defenseTemplate].faction === nextFaction
      ? state.defenseTemplate
      : getDefaultDefenseTemplateForFaction(nextFaction);

  const nextOptimizerPresetId = isPresetAllowedForFaction(
    state.optimizerPresetId,
    nextFaction,
    state.sandboxUnlockFactions,
  )
    ? state.optimizerPresetId
    : getDefaultOptimizerPresetForFaction(nextFaction);

  const nextInteractionMode =
    state.interactionMode.kind === 'place_new' &&
    !isPresetAllowedForFaction(
      state.interactionMode.presetId,
      nextFaction,
      state.sandboxUnlockFactions,
    )
      ? ({ kind: 'idle' } as const)
      : state.interactionMode;

  return {
    ...state,
    defendedTargetId: safeId,
    radars: nextRadars,
    defenseTemplate: nextDefenseTemplate,
    optimizerPresetId: nextOptimizerPresetId,
    interactionMode: nextInteractionMode,
    simResult: null,
    simStale: false,
    sweepResult: null,
    sweepStale: false,
    roseResult: safeId === state.defendedTargetId ? state.roseResult : null,
    roseStale: false,
    optimizerResult: null,
  };
}

export function setAtmosphereInState(
  state: ScenarioState,
  atmosphere: AtmospherePreset,
): ScenarioState {
  if (state.atmosphere === atmosphere) {
    return state;
  }
  return invalidateRoseAndOptimizer({
    ...state,
    atmosphere,
    simStale: state.simResult !== null,
  });
}

function resolveSmartJammerAnchor(state: ScenarioState): {
  readonly anchor: GeoPoint;
  readonly inboundBearing: number;
} {
  const defTarget = state.defendedTargetId
    ? (DEFENDED_TARGET_MAP[state.defendedTargetId] ?? null)
    : null;
  const anchor: GeoPoint =
    defTarget?.position ??
    state.waypoints[state.waypoints.length - 1] ?? {
      lat: state.hotspot.camera.center[1],
      lng: state.hotspot.camera.center[0],
    };

  if (state.waypoints.length >= 2 && state.waypoints[0]) {
    const d = haversineDistanceMeters(anchor, state.waypoints[0]);
    if (d > 5000) {
      return { anchor, inboundBearing: initialBearingDeg(anchor, state.waypoints[0]) };
    }
  }
  if (defTarget) {
    const opp = findNearestOpposingOrigin(defTarget);
    return { anchor, inboundBearing: initialBearingDeg(anchor, opp.position) };
  }
  return { anchor, inboundBearing: 60 };
}

/**
 * Updates the Standoff EW Jammer (SOJ). When toggled from disabled -> enabled (or when
 * repositioned > 350 km from the active defended asset/center), auto-places the jammer
 * ~130 km along the active inbound threat bearing and auto-aims `azimuthDeg` at the target.
 */
export function updateStandoffJammerInState(
  state: ScenarioState,
  patch: Partial<StandoffJammer> & { readonly autoAimTarget?: boolean },
): ScenarioState {
  const prev = state.standoffJammer;
  const nextEnabled = patch.enabled ?? prev.enabled;
  const turningOn = !prev.enabled && nextEnabled;

  let position = patch.position ? sanitizePosition(patch.position) : prev.position;
  let azimuthDeg =
    patch.azimuthDeg !== undefined
      ? Math.round(normalizeAzimuth(patch.azimuthDeg)) % 360
      : prev.azimuthDeg;

  const { anchor, inboundBearing } = resolveSmartJammerAnchor(state);

  if (turningOn && patch.position === undefined) {
    const distFromAnchorM = haversineDistanceMeters(position, anchor);
    if (distFromAnchorM > 350_000 || distFromAnchorM < 30_000) {
      position = sanitizePosition(destinationPoint(anchor, inboundBearing, 130_000));
    }
    if (patch.azimuthDeg === undefined) {
      azimuthDeg = Math.round(initialBearingDeg(position, anchor)) % 360;
    }
  } else if (patch.autoAimTarget) {
    azimuthDeg = Math.round(initialBearingDeg(position, anchor)) % 360;
  }

  const nextJammer: StandoffJammer = {
    enabled: nextEnabled,
    position,
    altitudeMsl: Math.round(clamp(patch.altitudeMsl ?? prev.altitudeMsl, 1000, 18000)),
    jamPowerKw: Math.round(
      clamp(patch.jamPowerKw ?? prev.jamPowerKw, MIN_SOJ_POWER_KW, MAX_SOJ_POWER_KW),
    ),
    azimuthDeg,
    beamWidthDeg: Math.round(clamp(patch.beamWidthDeg ?? prev.beamWidthDeg, 15, 90)),
  };

  return invalidateRoseAndOptimizer({
    ...state,
    standoffJammer: nextJammer,
    simStale: state.simResult !== null,
  });
}

export function toggleSelfProtectionJammingInState(
  state: ScenarioState,
  enabled?: boolean,
): ScenarioState {
  const nextVal = enabled ?? !state.selfProtectionJamming;
  if (nextVal === state.selfProtectionJamming) {
    return state;
  }
  return invalidateRoseAndOptimizer({
    ...state,
    selfProtectionJamming: nextVal,
    simStale: state.simResult !== null,
  });
}

export function setAllSamsEmconInState(state: ScenarioState, mode: EmconMode): ScenarioState {
  let changed = false;
  const nextRadars = state.radars.map((radar) => {
    const cat = RADAR_PRESETS[radar.presetId].category;
    if (cat === 'airborne' || cat === 'ewr' || cat === 'c2') {
      return radar;
    }
    if (radar.emconMode === mode) {
      return radar;
    }
    changed = true;
    return { ...radar, emconMode: mode };
  });
  if (!changed) {
    return state;
  }
  return invalidateRoseAndOptimizer({
    ...state,
    radars: nextRadars,
    simStale: state.simResult !== null,
  });
}

export function toggleNetworkedIaccsInState(
  state: ScenarioState,
  enabled?: boolean,
): ScenarioState {
  const nextVal = enabled ?? !state.networkedIaccs;
  if (nextVal === state.networkedIaccs) {
    return state;
  }
  return invalidateRoseAndOptimizer({
    ...state,
    networkedIaccs: nextVal,
    simConfig: {
      ...state.simConfig,
      networkedIaccs: nextVal,
    },
    simStale: state.simResult !== null,
  });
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
  const seadArmCount = Math.round(clamp(patch.seadArmCount ?? prev.seadArmCount ?? 0, 0, 6));
  const totWindowSec = Math.round(clamp(patch.totWindowSec ?? prev.totWindowSec ?? 10, 0, 60));
  const staggerIntervalSec = Math.round(
    clamp(patch.staggerIntervalSec ?? prev.staggerIntervalSec, 2, 60),
  );
  const prevMode: KeepOutMode =
    prev.keepOutMode ?? (prev.enforceKeepOut ? 'threat_aware' : 'off');
  let keepOutMode: KeepOutMode = prevMode;
  let enforceKeepOut = prev.enforceKeepOut;

  if (patch.keepOutMode !== undefined) {
    keepOutMode = patch.keepOutMode;
    enforceKeepOut = keepOutMode !== 'off';
  } else if (patch.enforceKeepOut !== undefined) {
    enforceKeepOut = patch.enforceKeepOut;
    keepOutMode = enforceKeepOut
      ? prevMode === 'off'
        ? 'threat_aware'
        : prevMode
      : 'off';
  }

  const networkedIaccs = patch.networkedIaccs ?? state.networkedIaccs;
  const keepOutChanged = enforceKeepOut !== prev.enforceKeepOut || keepOutMode !== prevMode;
  const iaccsChanged = networkedIaccs !== state.networkedIaccs;

  const updated: ScenarioState = {
    ...state,
    networkedIaccs,
    simStale: state.simResult !== null,
    simConfig: {
      trials,
      seed,
      raidSize,
      decoyCount,
      arrivalMode: patch.arrivalMode ?? prev.arrivalMode,
      staggerIntervalSec,
      doctrine: patch.doctrine ?? prev.doctrine,
      enforceKeepOut,
      keepOutMode,
      networkedIaccs,
      seadArmCount,
      totWindowSec,
    },
    sweepStale: state.sweepResult !== null,
  };

  return keepOutChanged || iaccsChanged ? invalidateRoseAndOptimizer(updated) : updated;
}

/**
 * Updates active sensitivity sweep axis or trials-per-point setting.
 */
export function updateSweepConfigInState(
  state: ScenarioState,
  patch: { readonly axis?: SensitivitySweepAxis; readonly trialsPerPoint?: number },
): ScenarioState {
  const nextAxis = patch.axis ?? state.sweepAxis;
  const nextTrials =
    patch.trialsPerPoint !== undefined
      ? Math.round(clamp(patch.trialsPerPoint, MIN_SWEEP_TRIALS_PER_POINT, MAX_SWEEP_TRIALS_PER_POINT))
      : state.sweepTrialsPerPoint;
  const changed = nextAxis !== state.sweepAxis || nextTrials !== state.sweepTrialsPerPoint;
  return {
    ...state,
    sweepAxis: nextAxis,
    sweepTrialsPerPoint: nextTrials,
    sweepStale: changed ? state.sweepResult !== null : state.sweepStale,
  };
}

/**
 * Generates a concise tactical tag summarizing the pinned A-baseline configuration.
 */
export function buildBaselineConfigTag(state: ScenarioState): string {
  const enabledRadars = state.radars.filter((r) => r.enabled);
  const groundSams = enabledRadars.filter((r) => {
    const cat = RADAR_PRESETS[r.presetId].category;
    return cat !== 'ewr' && cat !== 'airborne' && cat !== 'c2';
  });
  const anyAmbush = groundSams.some((r) => r.emconMode === 'ambush');
  const allAmbush = groundSams.length > 0 && groundSams.every((r) => r.emconMode === 'ambush');
  const emconTag = allAmbush ? 'Ambush' : anyAmbush ? 'Mixed EMCON' : 'Always-On';

  const parts: string[] = [
    `${enabledRadars.length} site${enabledRadars.length === 1 ? '' : 's'}`,
    state.networkedIaccs ? 'IACCS ON' : 'IACCS OFF',
    emconTag,
  ];
  if (state.standoffJammer.enabled) parts.push('SOJ');
  if (state.selfProtectionJamming) parts.push('SPJ');
  if ((state.simConfig.seadArmCount ?? 0) > 0) parts.push(`${state.simConfig.seadArmCount} SEAD`);
  if (state.atmosphere === 'maritime_ducting') parts.push('Ducting');
  if (state.atmosphere === 'monsoon_rain') parts.push('Rain');
  return parts.join(' · ');
}

/**
 * Pins the current Monte Carlo result as Baseline (A) for same-seed A/B layout comparison.
 */
export function pinAbBaselineInState(state: ScenarioState): ScenarioState {
  if (!state.simResult) {
    return state;
  }
  const activeRadarCount = state.radars.filter((r) => r.enabled).length;
  const baseline: AbComparisonBaseline = {
    pinnedAtIso: new Date().toISOString(),
    seed: state.simResult.seed >>> 0,
    configTag: buildBaselineConfigTag(state),
    result: state.simResult,
    activeRadarCount,
    networkedIaccs: state.networkedIaccs,
    atmosphere: state.atmosphere,
    sojEnabled: state.standoffJammer.enabled,
    spjEnabled: state.selfProtectionJamming,
    seadArmCount: state.simConfig.seadArmCount ?? 0,
  };
  return {
    ...state,
    abBaseline: baseline,
  };
}

export function clearAbBaselineInState(state: ScenarioState): ScenarioState {
  if (!state.abBaseline) {
    return state;
  }
  return {
    ...state,
    abBaseline: null,
  };
}

export function cycleMapDisplayModeInState(state: ScenarioState): ScenarioState {
  const next: MapDisplayMode =
    state.mapDisplayMode === 'full'
      ? 'clean_labels'
      : state.mapDisplayMode === 'clean_labels'
        ? 'cinematic'
        : 'full';
  return {
    ...state,
    mapDisplayMode: next,
  };
}

export function isMultiPayloadSalvoActive(state: ScenarioState): boolean {
  return state.salvoConfig.payloadCount > 1 || state.salvoConfig.decoyCount > 0;
}

export function updateSalvoConfigInState(
  state: ScenarioState,
  patch: Partial<SalvoPlaybackConfig>,
): ScenarioState {
  const prev = state.salvoConfig;
  const payloadCount = Math.round(
    clamp(patch.payloadCount ?? prev.payloadCount, 1, MAX_SALVO_PAYLOADS),
  );
  const decoyCount = Math.round(clamp(patch.decoyCount ?? prev.decoyCount, 0, MAX_SALVO_DECOYS));
  const spacingMode = patch.spacingMode ?? prev.spacingMode;
  const nextConfig: SalvoPlaybackConfig = { payloadCount, decoyCount, spacingMode };
  const active = payloadCount > 1 || decoyCount > 0;
  return {
    ...state,
    salvoConfig: nextConfig,
    salvoResult: active ? state.salvoResult : null,
    salvoComputing: active ? state.salvoComputing : false,
    playbackProgress: 0,
    isPlaying: false,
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
    const cat = RADAR_PRESETS[radar.presetId].category;
    if (cat === 'airborne' || cat === 'ewr' || cat === 'c2' || radar.missileSpeedMps <= 0) {
      continue;
    }
    if (haversineDistanceMeters(radar.position, targetPosition) <= maxDistM) {
      return true;
    }
  }
  return false;
}

export const AUTO_DISABLE_FAR_RADAR_KM = 400;

/**
 * Quick-deploys a faction-appropriate layered ground SAM template positioned around `target`
 * facing the nearest opposing launch origin, and auto-disables old radars farther than 400 km
 * (plus any out-of-faction sites when Sandbox Unlock is OFF).
 */
export function quickDeployDefenseForTarget(
  state: ScenarioState,
  target: DefendedTarget,
  templateId: DefenseTemplateId = state.defenseTemplate,
): ScenarioState {
  const targetFaction = target.defenderFaction;
  const requestedSpec = DEFENSE_TEMPLATES[templateId];
  const resolvedSpec =
    requestedSpec && (state.sandboxUnlockFactions || requestedSpec.faction === targetFaction)
      ? requestedSpec
      : DEFENSE_TEMPLATES[getDefaultDefenseTemplateForFaction(targetFaction)];

  const allowedSites = resolvedSpec.sites.filter((spec) =>
    isPresetAllowedForFaction(spec.presetId, targetFaction, state.sandboxUnlockFactions),
  );
  if (allowedSites.length === 0) {
    return state;
  }

  const origin = findNearestOpposingOrigin(target);
  const threatBearing = initialBearingDeg(target.position, origin.position);
  const shortTarget = target.name
    .replace(/\s+(AFS|Air Command|Rail-Road Bridge|IADS Sector|Airbase.*)$/i, '')
    .slice(0, 16);

  const farThresholdM = AUTO_DISABLE_FAR_RADAR_KM * 1000;
  const baseRadars: RadarSite[] = state.radars.map((radar) => {
    if (!radar.enabled) return radar;
    const tooFar = haversineDistanceMeters(radar.position, target.position) > farThresholdM;
    const wrongFaction =
      !state.sandboxUnlockFactions && !isRadarCompatibleWithFaction(radar, targetFaction);
    return tooFar || wrongFaction ? { ...radar, enabled: false } : radar;
  });

  while (baseRadars.length > MAX_RADARS - allowedSites.length) {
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

  const deployed: RadarSite[] = allowedSites.map((spec) => {
    const az = ((threatBearing + spec.bearingOffsetDeg) % 360 + 360) % 360;
    const pos = sanitizePosition(destinationPoint(target.position, az, spec.offsetDistM));
    const id = `qd-${target.id}-${spec.presetId}-${Date.now().toString(36)}-${uniqueCounter++}`;
    return createRadarFromPreset(spec.presetId, pos, id, {
      label: `${spec.labelPrefix} ${shortTarget}`.slice(0, MAX_RADAR_LABEL_LEN),
      sectorAzimuthDeg: Math.round(threatBearing) % 360,
    });
  });

  return invalidateRoseAndOptimizer({
    ...state,
    defenseTemplate: resolvedSpec.id,
    radars: [...baseRadars, ...deployed],
    selectedRadarId: deployed[0]?.id ?? state.selectedRadarId,
    interactionMode: { kind: 'idle' },
    simResult: null,
    simStale: false,
  });
}

/**
 * Deploys a ranked ridge candidate returned by the Gap-Filler Site Optimizer
 * directly into the active radar network and clears stale optimizer pins.
 */
export function deployOptimizedCandidateInState(
  state: ScenarioState,
  candidate: OptimizedSiteCandidate,
): ScenarioState {
  const baseRadars = [...state.radars];
  if (baseRadars.length >= MAX_RADARS) {
    baseRadars.pop();
  }
  const id = `opt-${candidate.presetId}-${Date.now().toString(36)}-${uniqueCounter++}`;
  const site = createRadarFromPreset(candidate.presetId, sanitizePosition(candidate.position), id, {
    label: candidate.label.slice(0, MAX_RADAR_LABEL_LEN),
    sectorAzimuthDeg: candidate.bearingFromTargetDeg,
  });

  return invalidateRoseAndOptimizer({
    ...state,
    radars: [...baseRadars, site],
    selectedRadarId: site.id,
    interactionMode: { kind: 'idle' },
    simResult: null,
  });
}

export function toggleTerrain3DState(
  state: ScenarioState,
  enabled?: boolean,
): ScenarioState {
  const next = enabled ?? !state.terrain3d;
  if (next === state.terrain3d) {
    return state;
  }
  return {
    ...state,
    terrain3d: next,
  };
}

export function setViewModeInState(
  state: ScenarioState,
  viewMode: ViewMode,
): ScenarioState {
  if (state.viewMode === viewMode) {
    return state;
  }
  return {
    ...state,
    viewMode,
    interactionMode: { kind: 'idle' },
    isPlaying: false,
    statusText: viewMode === 'strategic_overview' ? 'THEATER OVERVIEW' : state.statusText,
    statusTone: viewMode === 'strategic_overview' ? 'neutral' : state.statusTone,
  };
}

/**
 * Atomic Strategic Overview -> Tactical drill-down reducer:
 * Switches to `tactical`, loads the target's full-spectrum faction-legal defense package
 * (<= 8 batteries including C-UAS/SHORAD + sensor/C2), enables IACCS, and (in 'strike' mode)
 * auto-plots an opposing-faction inbound strike corridor.
 */
export function enterStrategicDrillDownInState(
  state: ScenarioState,
  targetId: string,
  hotspotId: HotspotPreset['id'],
  mode: 'defend' | 'strike',
): ScenarioState {
  const hotspot = HOTSPOT_MAP[hotspotId];
  const target = DEFENDED_TARGET_MAP[targetId];
  const base = createInitialScenarioState(hotspot, 'tactical');
  if (!target) {
    return {
      ...base,
      terrain3d: state.terrain3d,
      mapDisplayMode: state.mapDisplayMode,
      profileOpen: state.profileOpen,
    };
  }

  const fullRadars = getFullSpectrumDefenseForTarget(target.id);
  const opposingOrigin = findNearestOpposingOrigin(target);
  const waypoints =
    mode === 'strike'
      ? buildAttackRouteToTarget(opposingOrigin, target)
      : buildAttackRouteToTarget(opposingOrigin, target);

  return {
    ...base,
    terrain3d: state.terrain3d,
    mapDisplayMode: state.mapDisplayMode,
    profileOpen: state.profileOpen,
    defendedTargetId: target.id,
    radars: fullRadars.length > 0 ? fullRadars : base.radars,
    selectedRadarId: fullRadars[0]?.id ?? base.selectedRadarId,
    networkedIaccs: true,
    sandboxUnlockFactions: false,
    waypoints,
    attackAxes: [
      {
        id: 'axis-1',
        label: 'Axis 1',
        waypoints,
      },
    ],
    activeAxisId: 'axis-1',
    simConfig: {
      ...base.simConfig,
      networkedIaccs: true,
    },
    statusText: 'RAYCASTING…',
    statusTone: 'computing',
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
