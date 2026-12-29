import {
  analyzeAttackPath,
  collect1DRouteStripTiles,
  compositeViewsheds,
  computePeakEffectiveRangeKm,
  computeRadarPolarViewshed,
  computeVulnerabilityRose,
  createDemElevationSampler,
  createHybridDemElevationSampler,
  destinationPoint,
  effectiveStaticRadarRangeKm,
  geoToTileFractional,
  getSweepAxisValues,
  getTilesForBounds,
  haversineDistanceMeters,
  initialBearingDeg,
  MAX_ROUTE_Z11_TILES,
  optimizeGapFillerSites,
  type RadarPolarViewshed,
  runMonteCarloSimulation,
  runMultiPayloadPlayback,
  runSensitivitySweep,
  selectDemZoom,
  selectRouteStripZoom,
  type TileCoord,
  tileKey,
} from '../physics';
import type {
  AtmospherePreset,
  AttackAxis,
  DefendedTarget,
  FiringDoctrine,
  GeoPoint,
  KeepOutMode,
  MonteCarloConfig,
  OverlayCorners,
  RadarSite,
  SalvoPlaybackConfig,
  SensitivitySweepConfig,
  SiteOptimizerConfig,
  StandoffJammer,
  TargetProfile,
  ThreatProfile,
  ViewshedQuality,
  ViewshedStats,
  VulnerabilityRoseResult,
  WorkerRequest,
  WorkerResponse,
} from '../types';
import type { TerrariumTileCache } from './tileCache';

export type WorkerPostMessage = (message: WorkerResponse, transfer?: Transferable[]) => void;

interface QualityProfile {
  readonly numRays: number;
  readonly numSteps: number;
  readonly maxDimension: number;
}

const QUALITY_PROFILES: Readonly<Record<ViewshedQuality, QualityProfile>> = {
  preview: {
    numRays: 180,
    numSteps: 120,
    maxDimension: 256,
  },
  full: {
    numRays: 360,
    numSteps: 220,
    maxDimension: 512,
  },
};

const MAX_POLAR_CACHE_ENTRIES = 64;
const MAX_CANCELLED_IDS_TRACKED = 128;
/**
 * Cap terrain DEM tile-fetch radius for ultra-long-range BMD radars (600–900 km)
 * so mobile Safari never fetches hundreds of tiles; beyond 280 km from ground level
 * 4/3-Earth curvature already masks low terrain ridges.
 */
const MAX_TERRAIN_TILE_FETCH_KM = 280;

const EMPTY_CORNERS: OverlayCorners = [
  [0, 0],
  [0, 0],
  [0, 0],
  [0, 0],
];

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function buildPolarCacheKey(
  radar: RadarSite,
  target: TargetProfile,
  demZoom: number,
  quality: ViewshedQuality,
  atmosphere: AtmospherePreset,
  threat?: ThreatProfile,
  standoffJammer?: StandoffJammer | null,
  selfProtectionJamming = false,
): string {
  const ewKey =
    standoffJammer && standoffJammer.enabled
      ? `1:${standoffJammer.position.lat.toFixed(4)}:${standoffJammer.position.lng.toFixed(4)}:${standoffJammer.altitudeMsl}:${standoffJammer.jamPowerKw}:${standoffJammer.azimuthDeg}:${standoffJammer.beamWidthDeg}`
      : '0';
  return [
    radar.id,
    radar.position.lat.toFixed(5),
    radar.position.lng.toFixed(5),
    radar.refRangeKm,
    radar.maxInstrumentalRangeKm,
    radar.mountHeightMeters,
    radar.mountReference,
    radar.mastExtended40V6M ? 1 : 0,
    radar.sectorEnabled ? 1 : 0,
    radar.sectorWidthDeg,
    radar.sectorAzimuthDeg,
    radar.radarBand,
    radar.maxElevationDeg,
    radar.minInterceptAltMeters ?? 0,
    target.altitudeMeters,
    target.altitudeReference,
    target.rcsM2,
    target.rcsPresetId,
    atmosphere,
    threat?.id ?? 'none',
    ewKey,
    selfProtectionJamming ? 1 : 0,
    demZoom,
    quality,
  ].join('|');
}

/**
 * Adds DEM tile coordinates sampled every ~20 km along the geodesic from an active
 * Standoff Jammer to each enabled radar so ridge shielding always evaluates real DEM.
 */
function appendJammerRayTiles(
  unique: Map<string, TileCoord>,
  standoffJammer: StandoffJammer | null | undefined,
  radars: readonly RadarSite[],
  demZoom: number,
): void {
  if (!standoffJammer || !standoffJammer.enabled) {
    return;
  }
  const addPt = (pt: GeoPoint): void => {
    const c = geoToTileFractional(pt, demZoom);
    const key = tileKey(demZoom, c.tileX, c.tileY);
    if (!unique.has(key)) {
      unique.set(key, { z: demZoom, x: c.tileX, y: c.tileY });
    }
  };

  addPt(standoffJammer.position);
  for (const radar of radars) {
    if (!radar.enabled) continue;
    const distM = haversineDistanceMeters(standoffJammer.position, radar.position);
    if (distM <= 1) continue;
    const bearing = initialBearingDeg(standoffJammer.position, radar.position);
    const steps = Math.max(2, Math.min(40, Math.ceil(distM / 20_000)));
    for (let s = 1; s <= steps; s++) {
      addPt(destinationPoint(standoffJammer.position, bearing, (distM * s) / steps));
    }
  }
}

function collectRequiredTiles(
  radars: readonly RadarSite[],
  target: TargetProfile,
  demZoom: number,
  atmosphere: AtmospherePreset,
  threat?: ThreatProfile,
  standoffJammer?: StandoffJammer | null,
): readonly TileCoord[] {
  const unique = new Map<string, TileCoord>();

  for (const radar of radars) {
    const rangeKm = effectiveStaticRadarRangeKm(radar, target, atmosphere, threat);
    const rangeM = Math.min(rangeKm, MAX_TERRAIN_TILE_FETCH_KM) * 1000;
    if (rangeM <= 0) {
      continue;
    }

    let minLat = radar.position.lat;
    let maxLat = radar.position.lat;
    let minLng = radar.position.lng;
    let maxLng = radar.position.lng;

    for (let i = 0; i < 8; i++) {
      const probe = destinationPoint(radar.position, i * 45, rangeM);
      if (probe.lat < minLat) minLat = probe.lat;
      if (probe.lat > maxLat) maxLat = probe.lat;
      if (probe.lng < minLng) minLng = probe.lng;
      if (probe.lng > maxLng) maxLng = probe.lng;
    }

    const tiles = getTilesForBounds(
      { lat: minLat - 0.05, lng: minLng - 0.05 },
      { lat: maxLat + 0.05, lng: maxLng + 0.05 },
      demZoom,
    );
    for (const tile of tiles) {
      const key = tileKey(tile.z, tile.x, tile.y);
      if (!unique.has(key)) {
        unique.set(key, tile);
      }
    }
  }

  appendJammerRayTiles(unique, standoffJammer, radars, demZoom);
  return Array.from(unique.values());
}

function collectPathRequiredTiles(
  waypoints: readonly GeoPoint[],
  radars: readonly RadarSite[],
  targetRcsM2: number,
  threat: ThreatProfile,
  atmosphere: AtmospherePreset,
  demZoom: number,
  standoffJammer?: StandoffJammer | null,
): readonly TileCoord[] {
  if (waypoints.length === 0) {
    return [];
  }

  let minLat = Number.POSITIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  let minLng = Number.POSITIVE_INFINITY;
  let maxLng = Number.NEGATIVE_INFINITY;

  for (const wp of waypoints) {
    if (wp.lat < minLat) minLat = wp.lat;
    if (wp.lat > maxLat) maxLat = wp.lat;
    if (wp.lng < minLng) minLng = wp.lng;
    if (wp.lng > maxLng) maxLng = wp.lng;
  }

  // Sample along route legs every ~20 km so mid-leg short-range SAMs (QRSAM/Akash-NG) always fetch DEM tiles.
  const routeCheckPoints: GeoPoint[] = [];
  for (let i = 0; i < waypoints.length; i++) {
    const a = waypoints[i];
    if (!a) continue;
    routeCheckPoints.push(a);
    const b = waypoints[i + 1];
    if (!b) continue;
    const legDistM = haversineDistanceMeters(a, b);
    const steps = Math.max(1, Math.ceil(legDistM / 20_000));
    for (let s = 1; s < steps; s++) {
      const frac = s / steps;
      routeCheckPoints.push({
        lat: a.lat + (b.lat - a.lat) * frac,
        lng: a.lng + (b.lng - a.lng) * frac,
      });
    }
  }

  // Include enabled radars sized by peak possible aspect + VHF resonance effective range
  // so flanking stealth jets and VHF EWRs never sample unloaded DEM tiles.
  for (const radar of radars) {
    if (!radar.enabled) continue;
    const searchRangeM =
      computePeakEffectiveRangeKm(radar, targetRcsM2, threat, atmosphere) * 1000;
    const engageRangeM = radar.engagementRangeKm * 1000;
    const rangeM = Math.max(searchRangeM, engageRangeM);
    if (rangeM <= 0) continue;

    let nearRoute = false;
    for (const pt of routeCheckPoints) {
      if (haversineDistanceMeters(radar.position, pt) <= rangeM * 1.25) {
        nearRoute = true;
        break;
      }
    }
    if (!nearRoute) continue;

    if (radar.position.lat < minLat) minLat = radar.position.lat;
    if (radar.position.lat > maxLat) maxLat = radar.position.lat;
    if (radar.position.lng < minLng) minLng = radar.position.lng;
    if (radar.position.lng > maxLng) maxLng = radar.position.lng;
  }

  if (!Number.isFinite(minLat) || !Number.isFinite(maxLat)) {
    return [];
  }

  const unique = new Map<string, TileCoord>();
  const baseTiles = getTilesForBounds(
    { lat: minLat - 0.05, lng: minLng - 0.05 },
    { lat: maxLat + 0.05, lng: maxLng + 0.05 },
    demZoom,
  );
  for (const tile of baseTiles) {
    unique.set(tileKey(tile.z, tile.x, tile.y), tile);
  }
  appendJammerRayTiles(unique, standoffJammer, radars, demZoom);
  return Array.from(unique.values());
}

function collectMultiAxisTilesAndStrip(
  waypoints: readonly GeoPoint[],
  secondaryAxes: readonly AttackAxis[] | undefined,
  enabledRadars: readonly RadarSite[],
  rcsM2: number,
  threat: ThreatProfile,
  atmosphere: AtmospherePreset,
  baseDemZoom: 8 | 9 | 10,
  standoffJammer: StandoffJammer | null,
): { readonly allTiles: readonly TileCoord[]; readonly stripZoom: 8 | 9 | 10 | 11; readonly hasStrip: boolean } {
  const allAxesWps: readonly (readonly GeoPoint[])[] = [
    waypoints,
    ...(secondaryAxes ?? []).filter((a) => a.waypoints.length >= 2).map((a) => a.waypoints),
  ];

  const baseMap = new Map<string, TileCoord>();
  for (const wps of allAxesWps) {
    const tiles = collectPathRequiredTiles(
      wps,
      enabledRadars,
      rcsM2,
      threat,
      atmosphere,
      baseDemZoom,
      standoffJammer,
    );
    for (const t of tiles) {
      baseMap.set(tileKey(t.z, t.x, t.y), t);
    }
  }

  // Evaluate combined z11 1D strip tile budget across ALL active axes (<= 36 tiles -> z11, else fallback to z10)
  const z11Union = new Map<string, TileCoord>();
  for (const wps of allAxesWps) {
    for (const t of collect1DRouteStripTiles(wps, 11)) {
      z11Union.set(tileKey(t.z, t.x, t.y), t);
    }
  }

  let stripZoom: 8 | 9 | 10 | 11 = baseDemZoom;
  let stripTiles: TileCoord[] = [];
  if (z11Union.size > 0 && z11Union.size <= MAX_ROUTE_Z11_TILES) {
    stripZoom = 11;
    stripTiles = Array.from(z11Union.values());
  } else if (baseDemZoom < 10) {
    const z10Union = new Map<string, TileCoord>();
    for (const wps of allAxesWps) {
      for (const t of collect1DRouteStripTiles(wps, 10)) {
        z10Union.set(tileKey(t.z, t.x, t.y), t);
      }
    }
    if (z10Union.size > 0 && z10Union.size <= MAX_ROUTE_Z11_TILES * 2) {
      stripZoom = 10;
      stripTiles = Array.from(z10Union.values());
    }
  }

  return {
    allTiles: [...baseMap.values(), ...stripTiles],
    stripZoom,
    hasStrip: stripTiles.length > 0 && stripZoom > baseDemZoom,
  };
}

function collectRoseRequiredTiles(
  center: GeoPoint,
  corridorLengthKm: number,
  radars: readonly RadarSite[],
  targetRcsM2: number,
  threat: ThreatProfile,
  atmosphere: AtmospherePreset,
  demZoom: number,
): readonly TileCoord[] {
  const radiusM = Math.max(40, corridorLengthKm) * 1000;
  let minLat = center.lat;
  let maxLat = center.lat;
  let minLng = center.lng;
  let maxLng = center.lng;

  for (let i = 0; i < 8; i++) {
    const probe = destinationPoint(center, i * 45, radiusM);
    if (probe.lat < minLat) minLat = probe.lat;
    if (probe.lat > maxLat) maxLat = probe.lat;
    if (probe.lng < minLng) minLng = probe.lng;
    if (probe.lng > maxLng) maxLng = probe.lng;
  }

  for (const radar of radars) {
    if (!radar.enabled) continue;
    const rangeM =
      computePeakEffectiveRangeKm(radar, targetRcsM2, threat, atmosphere) * 1000;
    if (rangeM <= 0) continue;
    if (haversineDistanceMeters(radar.position, center) <= radiusM + rangeM) {
      if (radar.position.lat < minLat) minLat = radar.position.lat;
      if (radar.position.lat > maxLat) maxLat = radar.position.lat;
      if (radar.position.lng < minLng) minLng = radar.position.lng;
      if (radar.position.lng > maxLng) maxLng = radar.position.lng;
    }
  }

  return getTilesForBounds(
    { lat: minLat - 0.05, lng: minLng - 0.05 },
    { lat: maxLat + 0.05, lng: maxLng + 0.05 },
    demZoom,
  );
}

/**
 * Pure coordinator for the viewshed, attack-path, Monte Carlo, Vulnerability Rose &
 * Site Optimizer Web Worker (injectable cache and postMessage for direct Vitest coverage).
 */
export class ViewshedWorkerEngine {
  private readonly tileCache: TerrariumTileCache;
  private readonly postMessage: WorkerPostMessage;
  private readonly polarCache = new Map<string, RadarPolarViewshed>();
  private readonly cancelledViewshedIds = new Set<number>();
  private readonly cancelledPathIds = new Set<number>();
  private readonly cancelledSimIds = new Set<number>();
  private readonly cancelledRoseIds = new Set<number>();
  private readonly cancelledOptimizerIds = new Set<number>();
  private readonly cancelledSweepIds = new Set<number>();
  private readonly cancelledSalvoIds = new Set<number>();
  private latestViewshedRequestId = 0;
  private latestPathRequestId = 0;
  private latestSimRequestId = 0;
  private latestRoseRequestId = 0;
  private latestOptimizerRequestId = 0;
  private latestSweepRequestId = 0;
  private latestSalvoRequestId = 0;

  constructor(tileCache: TerrariumTileCache, postMessage: WorkerPostMessage) {
    this.tileCache = tileCache;
    this.postMessage = postMessage;
  }

  private trackCancelled(set: Set<number>, requestId: number): void {
    set.add(requestId);
    if (set.size > MAX_CANCELLED_IDS_TRACKED) {
      const oldest = set.values().next().value;
      if (oldest !== undefined) {
        set.delete(oldest);
      }
    }
  }

  private isViewshedStale(requestId: number): boolean {
    return (
      requestId !== this.latestViewshedRequestId ||
      this.cancelledViewshedIds.has(requestId)
    );
  }

  private isPathStale(requestId: number): boolean {
    return (
      requestId !== this.latestPathRequestId ||
      this.cancelledPathIds.has(requestId)
    );
  }

  private isSimStale(requestId: number): boolean {
    return (
      requestId !== this.latestSimRequestId ||
      this.cancelledSimIds.has(requestId)
    );
  }

  private isRoseStale(requestId: number): boolean {
    return (
      requestId !== this.latestRoseRequestId ||
      this.cancelledRoseIds.has(requestId)
    );
  }

  private isOptimizerStale(requestId: number): boolean {
    return (
      requestId !== this.latestOptimizerRequestId ||
      this.cancelledOptimizerIds.has(requestId)
    );
  }

  private isSweepStale(requestId: number): boolean {
    return (
      requestId !== this.latestSweepRequestId ||
      this.cancelledSweepIds.has(requestId)
    );
  }

  private isSalvoStale(requestId: number): boolean {
    return (
      requestId !== this.latestSalvoRequestId ||
      this.cancelledSalvoIds.has(requestId)
    );
  }

  private getPolarCached(key: string): RadarPolarViewshed | undefined {
    const existing = this.polarCache.get(key);
    if (!existing) {
      return undefined;
    }
    this.polarCache.delete(key);
    this.polarCache.set(key, existing);
    return existing;
  }

  private putPolarCached(key: string, polar: RadarPolarViewshed): void {
    if (this.polarCache.has(key)) {
      this.polarCache.delete(key);
    } else if (this.polarCache.size >= MAX_POLAR_CACHE_ENTRIES) {
      const oldestKey = this.polarCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.polarCache.delete(oldestKey);
      }
    }
    this.polarCache.set(key, polar);
  }

  async handleMessage(request: WorkerRequest): Promise<void> {
    if (request.type === 'CLEAR_CACHE') {
      this.tileCache.clear();
      this.polarCache.clear();
      return;
    }

    if (request.type === 'CANCEL') {
      if (request.channel === 'viewshed' || request.channel === 'all') {
        this.trackCancelled(this.cancelledViewshedIds, request.requestId);
      }
      if (request.channel === 'path' || request.channel === 'all') {
        this.trackCancelled(this.cancelledPathIds, request.requestId);
      }
      if (request.channel === 'simulation' || request.channel === 'all') {
        this.trackCancelled(this.cancelledSimIds, request.requestId);
      }
      if (request.channel === 'rose' || request.channel === 'all') {
        this.trackCancelled(this.cancelledRoseIds, request.requestId);
      }
      if (request.channel === 'optimizer' || request.channel === 'all') {
        this.trackCancelled(this.cancelledOptimizerIds, request.requestId);
      }
      if (request.channel === 'sweep' || request.channel === 'all') {
        this.trackCancelled(this.cancelledSweepIds, request.requestId);
      }
      if (request.channel === 'salvo' || request.channel === 'all') {
        this.trackCancelled(this.cancelledSalvoIds, request.requestId);
      }
      return;
    }

    if (request.type === 'ANALYZE_PATH') {
      await this.analyzePath(
        request.requestId,
        request.radars,
        request.target,
        request.threat,
        request.waypoints,
        request.networkedIaccs ?? false,
        request.defendedTarget ?? null,
        request.effectiveKeepOutKm ?? 0,
        request.atmosphere ?? 'standard',
        request.standoffJammer ?? null,
        request.selfProtectionJamming ?? false,
      );
      return;
    }

    if (request.type === 'RUN_MONTE_CARLO') {
      await this.runMonteCarlo(
        request.requestId,
        request.radars,
        request.target,
        request.threat,
        request.waypoints,
        request.secondaryAxes,
        request.defendedTarget,
        request.config,
        request.atmosphere ?? 'standard',
        request.standoffJammer ?? null,
        request.selfProtectionJamming ?? false,
      );
      return;
    }

    if (request.type === 'RUN_SENSITIVITY_SWEEP') {
      await this.runSweep(
        request.requestId,
        request.radars,
        request.target,
        request.threat,
        request.waypoints,
        request.secondaryAxes,
        request.defendedTarget,
        request.baseSimConfig,
        request.sweepConfig,
        request.atmosphere ?? 'standard',
        request.standoffJammer ?? null,
        request.selfProtectionJamming ?? false,
      );
      return;
    }

    if (request.type === 'COMPUTE_VULNERABILITY_ROSE') {
      await this.computeRose(
        request.requestId,
        request.radars,
        request.target,
        request.threat,
        request.defendedTarget,
        request.corridorLengthKm,
        request.enforceKeepOut,
        request.keepOutMode,
        request.networkedIaccs,
        request.atmosphere ?? 'standard',
        request.standoffJammer ?? null,
        request.selfProtectionJamming ?? false,
      );
      return;
    }

    if (request.type === 'OPTIMIZE_GAP_FILLER') {
      await this.optimizeSites(
        request.requestId,
        request.radars,
        request.target,
        request.threat,
        request.defendedTarget,
        request.config,
        request.baselineRose ?? null,
        request.atmosphere ?? 'standard',
        request.standoffJammer ?? null,
        request.selfProtectionJamming ?? false,
      );
      return;
    }

    if (request.type === 'RUN_SALVO_PLAYBACK') {
      await this.runSalvo(
        request.requestId,
        request.radars,
        request.target,
        request.threat,
        request.waypoints,
        request.secondaryAxes,
        request.defendedTarget,
        request.effectiveKeepOutKm,
        request.networkedIaccs,
        request.doctrine,
        request.salvoConfig,
        request.atmosphere ?? 'standard',
        request.standoffJammer ?? null,
        request.selfProtectionJamming ?? false,
        request.seed ?? 4242,
      );
      return;
    }

    await this.computeViewshed(
      request.requestId,
      request.radars,
      request.target,
      request.quality,
      request.atmosphere ?? 'standard',
      request.threat,
      request.standoffJammer ?? null,
      request.selfProtectionJamming ?? false,
    );
  }

  private async computeRose(
    requestId: number,
    radars: readonly RadarSite[],
    target: TargetProfile,
    threat: ThreatProfile,
    defendedTarget: DefendedTarget,
    corridorLengthKm: number,
    enforceKeepOut: boolean,
    keepOutMode: KeepOutMode | undefined,
    networkedIaccs: boolean,
    atmosphere: AtmospherePreset,
    standoffJammer: StandoffJammer | null,
    selfProtectionJamming: boolean,
  ): Promise<void> {
    if (requestId < this.latestRoseRequestId || this.cancelledRoseIds.has(requestId)) {
      this.postMessage({ type: 'CANCELLED', requestId, channel: 'rose' });
      return;
    }

    this.latestRoseRequestId = requestId;

    try {
      const demZoom = selectDemZoom(corridorLengthKm);
      const baseTiles = collectRoseRequiredTiles(
        defendedTarget.position,
        corridorLengthKm,
        radars,
        target.rcsM2,
        threat,
        atmosphere,
        demZoom,
      );
      const tileMap = new Map<string, TileCoord>();
      for (const t of baseTiles) tileMap.set(tileKey(t.z, t.x, t.y), t);
      appendJammerRayTiles(tileMap, standoffJammer, radars, demZoom);
      const tiles = Array.from(tileMap.values());

      const batch = await this.tileCache.ensureTiles(tiles, {
        shouldCancel: () => this.isRoseStale(requestId),
      });

      if (this.isRoseStale(requestId) || batch.cancelled) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'rose' });
        return;
      }

      const sampler = createDemElevationSampler(this.tileCache.asDemTileSource(demZoom));
      const result = computeVulnerabilityRose(
        defendedTarget,
        radars,
        target,
        threat,
        sampler,
        {
          corridorLengthKm,
          enforceKeepOut,
          keepOutMode,
          networkedIaccs,
          atmosphere,
          standoffJammer,
          selfProtectionJamming,
          shouldCancel: () => this.isRoseStale(requestId),
          onProgress: (completed, total) => {
            if (!this.isRoseStale(requestId)) {
              this.postMessage({
                type: 'PROGRESS',
                requestId,
                channel: 'rose',
                stage: 'scanning_rose',
                completed,
                total,
              });
            }
          },
        },
      );

      if (!result || this.isRoseStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'rose' });
        return;
      }

      this.postMessage({
        type: 'ROSE_RESULT',
        requestId,
        result,
      });
    } catch (error) {
      if (this.isRoseStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'rose' });
        return;
      }
      const message = error instanceof Error ? error.message : 'Vulnerability rose scan failed';
      this.postMessage({
        type: 'ERROR',
        requestId,
        channel: 'rose',
        message,
        recoverable: true,
      });
    }
  }

  private async optimizeSites(
    requestId: number,
    radars: readonly RadarSite[],
    target: TargetProfile,
    threat: ThreatProfile,
    defendedTarget: DefendedTarget,
    config: SiteOptimizerConfig,
    baselineRose: VulnerabilityRoseResult | null,
    atmosphere: AtmospherePreset,
    standoffJammer: StandoffJammer | null,
    selfProtectionJamming: boolean,
  ): Promise<void> {
    if (requestId < this.latestOptimizerRequestId || this.cancelledOptimizerIds.has(requestId)) {
      this.postMessage({ type: 'CANCELLED', requestId, channel: 'optimizer' });
      return;
    }

    this.latestOptimizerRequestId = requestId;

    try {
      const demZoom = selectDemZoom(Math.max(config.corridorLengthKm, config.maxRadiusKm * 2));
      const baseTiles = collectRoseRequiredTiles(
        defendedTarget.position,
        Math.max(config.corridorLengthKm, config.maxRadiusKm + 20),
        radars,
        target.rcsM2,
        threat,
        atmosphere,
        demZoom,
      );
      const tileMap = new Map<string, TileCoord>();
      for (const t of baseTiles) tileMap.set(tileKey(t.z, t.x, t.y), t);
      appendJammerRayTiles(tileMap, standoffJammer, radars, demZoom);
      const tiles = Array.from(tileMap.values());

      const batch = await this.tileCache.ensureTiles(tiles, {
        shouldCancel: () => this.isOptimizerStale(requestId),
      });

      if (this.isOptimizerStale(requestId) || batch.cancelled) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'optimizer' });
        return;
      }

      const sampler = createDemElevationSampler(this.tileCache.asDemTileSource(demZoom));
      const result = optimizeGapFillerSites(
        defendedTarget,
        radars,
        target,
        threat,
        config,
        sampler,
        {
          baselineRose,
          atmosphere,
          standoffJammer,
          selfProtectionJamming,
          shouldCancel: () => this.isOptimizerStale(requestId),
          onProgress: (completed, total) => {
            if (!this.isOptimizerStale(requestId)) {
              this.postMessage({
                type: 'PROGRESS',
                requestId,
                channel: 'optimizer',
                stage: 'optimizing',
                completed,
                total,
              });
            }
          },
        },
      );

      if (!result || this.isOptimizerStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'optimizer' });
        return;
      }

      this.postMessage({
        type: 'OPTIMIZER_RESULT',
        requestId,
        result,
      });
    } catch (error) {
      if (this.isOptimizerStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'optimizer' });
        return;
      }
      const message = error instanceof Error ? error.message : 'Gap-filler site optimization failed';
      this.postMessage({
        type: 'ERROR',
        requestId,
        channel: 'optimizer',
        message,
        recoverable: true,
      });
    }
  }

  private async runSalvo(
    requestId: number,
    radars: readonly RadarSite[],
    target: TargetProfile,
    threat: ThreatProfile,
    waypoints: readonly GeoPoint[],
    secondaryAxes: readonly AttackAxis[] | undefined,
    defendedTarget: DefendedTarget | null,
    effectiveKeepOutKm: number,
    networkedIaccs: boolean,
    doctrine: FiringDoctrine,
    salvoConfig: SalvoPlaybackConfig,
    atmosphere: AtmospherePreset,
    standoffJammer: StandoffJammer | null,
    selfProtectionJamming: boolean,
    seed: number,
  ): Promise<void> {
    if (requestId < this.latestSalvoRequestId || this.cancelledSalvoIds.has(requestId)) {
      this.postMessage({ type: 'CANCELLED', requestId, channel: 'salvo' });
      return;
    }

    this.latestSalvoRequestId = requestId;

    try {
      const enabledRadars = radars.filter(
        (r) => r.enabled && computePeakEffectiveRangeKm(r, target.rcsM2, threat, atmosphere) > 0,
      );
      const maxRangeKm =
        enabledRadars.length > 0
          ? Math.max(
              ...enabledRadars.map((r) =>
                computePeakEffectiveRangeKm(r, target.rcsM2, threat, atmosphere),
              ),
            )
          : 100;
      const baseDemZoom = selectDemZoom(maxRangeKm);
      const tilePlan = collectMultiAxisTilesAndStrip(
        waypoints,
        secondaryAxes,
        enabledRadars,
        target.rcsM2,
        threat,
        atmosphere,
        baseDemZoom,
        standoffJammer,
      );

      const batch = await this.tileCache.ensureTiles(tilePlan.allTiles, {
        shouldCancel: () => this.isSalvoStale(requestId),
      });

      if (this.isSalvoStale(requestId) || batch.cancelled) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'salvo' });
        return;
      }

      const baseSource = this.tileCache.asDemTileSource(baseDemZoom);
      const sampler = tilePlan.hasStrip
        ? createHybridDemElevationSampler(
            this.tileCache.asDemTileSource(tilePlan.stripZoom),
            baseSource,
          )
        : createDemElevationSampler(baseSource);

      const result = runMultiPayloadPlayback(
        waypoints,
        radars,
        target,
        threat,
        salvoConfig,
        sampler,
        {
          secondaryAxes,
          defendedTarget,
          effectiveKeepOutKm,
          networkedIaccs,
          doctrine,
          atmosphere,
          standoffJammer,
          selfProtectionJamming,
          seed,
          shouldCancel: () => this.isSalvoStale(requestId),
        },
      );

      if (!result || this.isSalvoStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'salvo' });
        return;
      }

      this.postMessage({
        type: 'SALVO_PLAYBACK_RESULT',
        requestId,
        result,
      });
    } catch (error) {
      if (this.isSalvoStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'salvo' });
        return;
      }
      const message = error instanceof Error ? error.message : 'Salvo playback computation failed';
      this.postMessage({
        type: 'ERROR',
        requestId,
        channel: 'salvo',
        message,
        recoverable: true,
      });
    }
  }

  private async runSweep(
    requestId: number,
    radars: readonly RadarSite[],
    target: TargetProfile,
    threat: ThreatProfile,
    waypoints: readonly GeoPoint[],
    secondaryAxes: readonly AttackAxis[] | undefined,
    defendedTarget: DefendedTarget | null,
    baseSimConfig: MonteCarloConfig,
    sweepConfig: SensitivitySweepConfig,
    atmosphere: AtmospherePreset,
    standoffJammer: StandoffJammer | null,
    selfProtectionJamming: boolean,
  ): Promise<void> {
    if (requestId < this.latestSweepRequestId || this.cancelledSweepIds.has(requestId)) {
      this.postMessage({ type: 'CANCELLED', requestId, channel: 'sweep' });
      return;
    }

    this.latestSweepRequestId = requestId;

    try {
      const axisValues = getSweepAxisValues(sweepConfig.axis, sweepConfig.values);
      // For RCS sweeps, size tile prefetch using max(rcsValues) so high-RCS points never hit unloaded tiles.
      const prefetchRcsM2 =
        sweepConfig.axis === 'rcs'
          ? Math.max(target.rcsM2, ...axisValues)
          : target.rcsM2;

      const enabledRadars = radars.filter(
        (r) => r.enabled && computePeakEffectiveRangeKm(r, prefetchRcsM2, threat, atmosphere) > 0,
      );
      const maxRangeKm =
        enabledRadars.length > 0
          ? Math.max(
              ...enabledRadars.map((r) =>
                computePeakEffectiveRangeKm(r, prefetchRcsM2, threat, atmosphere),
              ),
            )
          : 100;
      const baseDemZoom = selectDemZoom(maxRangeKm);
      const tilePlan = collectMultiAxisTilesAndStrip(
        waypoints,
        secondaryAxes,
        enabledRadars,
        prefetchRcsM2,
        threat,
        atmosphere,
        baseDemZoom,
        standoffJammer,
      );

      const batch = await this.tileCache.ensureTiles(tilePlan.allTiles, {
        shouldCancel: () => this.isSweepStale(requestId),
      });

      if (this.isSweepStale(requestId) || batch.cancelled) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'sweep' });
        return;
      }

      const baseSource = this.tileCache.asDemTileSource(baseDemZoom);
      const sampler = tilePlan.hasStrip
        ? createHybridDemElevationSampler(
            this.tileCache.asDemTileSource(tilePlan.stripZoom),
            baseSource,
          )
        : createDemElevationSampler(baseSource);

      const result = runSensitivitySweep(
        waypoints,
        radars,
        target,
        threat,
        defendedTarget,
        baseSimConfig,
        sweepConfig,
        sampler,
        {
          secondaryAxes,
          atmosphere,
          standoffJammer,
          selfProtectionJamming,
          shouldCancel: () => this.isSweepStale(requestId),
          onProgress: (completed, total) => {
            if (!this.isSweepStale(requestId)) {
              this.postMessage({
                type: 'PROGRESS',
                requestId,
                channel: 'sweep',
                stage: 'sweeping',
                completed,
                total,
              });
            }
          },
        },
      );

      if (!result || this.isSweepStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'sweep' });
        return;
      }

      this.postMessage({
        type: 'SENSITIVITY_SWEEP_RESULT',
        requestId,
        result,
      });
    } catch (error) {
      if (this.isSweepStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'sweep' });
        return;
      }
      const message = error instanceof Error ? error.message : 'Sensitivity sweep failed';
      this.postMessage({
        type: 'ERROR',
        requestId,
        channel: 'sweep',
        message,
        recoverable: true,
      });
    }
  }

  private async runMonteCarlo(
    requestId: number,
    radars: readonly RadarSite[],
    target: TargetProfile,
    threat: ThreatProfile,
    waypoints: readonly GeoPoint[],
    secondaryAxes: readonly AttackAxis[] | undefined,
    defendedTarget: DefendedTarget | null,
    config: MonteCarloConfig,
    atmosphere: AtmospherePreset,
    standoffJammer: StandoffJammer | null,
    selfProtectionJamming: boolean,
  ): Promise<void> {
    if (requestId < this.latestSimRequestId || this.cancelledSimIds.has(requestId)) {
      this.postMessage({ type: 'CANCELLED', requestId, channel: 'simulation' });
      return;
    }

    this.latestSimRequestId = requestId;

    try {
      const enabledRadars = radars.filter(
        (r) => r.enabled && computePeakEffectiveRangeKm(r, target.rcsM2, threat, atmosphere) > 0,
      );
      const maxRangeKm =
        enabledRadars.length > 0
          ? Math.max(
              ...enabledRadars.map((r) =>
                computePeakEffectiveRangeKm(r, target.rcsM2, threat, atmosphere),
              ),
            )
          : 100;
      const baseDemZoom = selectDemZoom(maxRangeKm);
      const tilePlan = collectMultiAxisTilesAndStrip(
        waypoints,
        secondaryAxes,
        enabledRadars,
        target.rcsM2,
        threat,
        atmosphere,
        baseDemZoom,
        standoffJammer,
      );

      const batch = await this.tileCache.ensureTiles(tilePlan.allTiles, {
        shouldCancel: () => this.isSimStale(requestId),
      });

      if (this.isSimStale(requestId) || batch.cancelled) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'simulation' });
        return;
      }

      const baseSource = this.tileCache.asDemTileSource(baseDemZoom);
      const sampler = tilePlan.hasStrip
        ? createHybridDemElevationSampler(
            this.tileCache.asDemTileSource(tilePlan.stripZoom),
            baseSource,
          )
        : createDemElevationSampler(baseSource);

      const result = runMonteCarloSimulation(
        waypoints,
        radars,
        target,
        threat,
        defendedTarget,
        config,
        sampler,
        {
          secondaryAxes,
          atmosphere,
          standoffJammer,
          selfProtectionJamming,
          shouldCancel: () => this.isSimStale(requestId),
          onProgress: (completed, total) => {
            if (!this.isSimStale(requestId)) {
              this.postMessage({
                type: 'PROGRESS',
                requestId,
                channel: 'simulation',
                stage: 'simulating',
                completed,
                total,
              });
            }
          },
        },
      );

      if (!result || this.isSimStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'simulation' });
        return;
      }

      this.postMessage({
        type: 'SIMULATION_RESULT',
        requestId,
        result,
      });
    } catch (error) {
      if (this.isSimStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'simulation' });
        return;
      }
      const message = error instanceof Error ? error.message : 'Monte Carlo simulation failed';
      this.postMessage({
        type: 'ERROR',
        requestId,
        channel: 'simulation',
        message,
        recoverable: true,
      });
    }
  }

  private async analyzePath(
    requestId: number,
    radars: readonly RadarSite[],
    target: TargetProfile,
    threat: ThreatProfile,
    waypoints: readonly GeoPoint[],
    networkedIaccs: boolean,
    defendedTarget: DefendedTarget | null,
    effectiveKeepOutKm: number,
    atmosphere: AtmospherePreset,
    standoffJammer: StandoffJammer | null,
    selfProtectionJamming: boolean,
  ): Promise<void> {
    if (requestId < this.latestPathRequestId || this.cancelledPathIds.has(requestId)) {
      this.postMessage({ type: 'CANCELLED', requestId, channel: 'path' });
      return;
    }

    this.latestPathRequestId = requestId;

    try {
      const enabledRadars = radars.filter(
        (r) => r.enabled && computePeakEffectiveRangeKm(r, target.rcsM2, threat, atmosphere) > 0,
      );
      const maxRangeKm =
        enabledRadars.length > 0
          ? Math.max(
              ...enabledRadars.map((r) =>
                computePeakEffectiveRangeKm(r, target.rcsM2, threat, atmosphere),
              ),
            )
          : 100;
      const baseDemZoom = selectDemZoom(maxRangeKm);
      const baseTiles = collectPathRequiredTiles(
        waypoints,
        enabledRadars,
        target.rcsM2,
        threat,
        atmosphere,
        baseDemZoom,
        standoffJammer,
      );
      const stripSpec = selectRouteStripZoom(waypoints, baseDemZoom);
      const allTiles = stripSpec.tiles.length > 0 ? [...baseTiles, ...stripSpec.tiles] : baseTiles;

      const batch = await this.tileCache.ensureTiles(allTiles, {
        shouldCancel: () => this.isPathStale(requestId),
      });

      if (this.isPathStale(requestId) || batch.cancelled) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'path' });
        return;
      }

      const useHybridHiRes = stripSpec.zoom > baseDemZoom && stripSpec.tiles.length > 0;
      const baseSource = this.tileCache.asDemTileSource(baseDemZoom);
      const sampler = useHybridHiRes
        ? createHybridDemElevationSampler(
            this.tileCache.asDemTileSource(stripSpec.zoom),
            baseSource,
          )
        : createDemElevationSampler(baseSource);

      const analysis = analyzeAttackPath(waypoints, radars, target, threat, sampler, {
        sampleCount: 300,
        networkedIaccs,
        defendedTarget,
        effectiveKeepOutKm,
        atmosphere,
        standoffJammer,
        selfProtectionJamming,
        routeDemZoom: useHybridHiRes ? stripSpec.zoom : baseDemZoom,
        shouldCancel: () => this.isPathStale(requestId),
      });

      if (!analysis || this.isPathStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'path' });
        return;
      }

      this.postMessage({
        type: 'PATH_RESULT',
        requestId,
        analysis,
      });
    } catch (error) {
      if (this.isPathStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'path' });
        return;
      }
      const message = error instanceof Error ? error.message : 'Attack path analysis failed';
      this.postMessage({
        type: 'ERROR',
        requestId,
        channel: 'path',
        message,
        recoverable: true,
      });
    }
  }

  private async computeViewshed(
    requestId: number,
    radars: readonly RadarSite[],
    target: TargetProfile,
    quality: ViewshedQuality,
    atmosphere: AtmospherePreset,
    threat?: ThreatProfile,
    standoffJammer?: StandoffJammer | null,
    selfProtectionJamming = false,
  ): Promise<void> {
    if (requestId < this.latestViewshedRequestId || this.cancelledViewshedIds.has(requestId)) {
      this.postMessage({ type: 'CANCELLED', requestId, channel: 'viewshed' });
      return;
    }

    this.latestViewshedRequestId = requestId;
    const startMs = nowMs();

    try {
      const activeRadars = radars.filter(
        (radar) =>
          radar.enabled &&
          effectiveStaticRadarRangeKm(radar, target, atmosphere, threat) > 0,
      );

      if (activeRadars.length === 0) {
        const emptyBuffer = new ArrayBuffer(0);
        const stats: ViewshedStats = {
          activeRadarCount: 0,
          demZoom: 9,
          computeTimeMs: Math.round(nowMs() - startMs),
          tilesFetched: 0,
          tilesCached: 0,
          tileErrors: 0,
          coverageAreaKm2: 0,
          overlapAreaKm2: 0,
          brochureAreaKm2: 0,
          coverageVsBrochurePct: 0,
          siteGroundElevationsM: {},
        };
        this.postMessage(
          {
            type: 'VIEWSHED_RESULT',
            requestId,
            quality,
            width: 0,
            height: 0,
            bounds: EMPTY_CORNERS,
            rgbaBuffer: emptyBuffer,
            stats,
          },
          [emptyBuffer],
        );
        return;
      }

      const maxRangeKm = Math.max(
        ...activeRadars.map((radar) =>
          effectiveStaticRadarRangeKm(radar, target, atmosphere, threat),
        ),
      );
      const demZoom = selectDemZoom(maxRangeKm);
      const tiles = collectRequiredTiles(
        activeRadars,
        target,
        demZoom,
        atmosphere,
        threat,
        standoffJammer,
      );

      const batchStats = await this.tileCache.ensureTiles(tiles, {
        shouldCancel: () => this.isViewshedStale(requestId),
        onProgress: (completed, total) => {
          if (!this.isViewshedStale(requestId)) {
            this.postMessage({
              type: 'PROGRESS',
              requestId,
              channel: 'viewshed',
              stage: 'fetching_tiles',
              completed,
              total,
            });
          }
        },
      });

      if (this.isViewshedStale(requestId) || batchStats.cancelled) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'viewshed' });
        return;
      }

      const profile = QUALITY_PROFILES[quality];
      const sampler = createDemElevationSampler(this.tileCache.asDemTileSource(demZoom));
      const polars: RadarPolarViewshed[] = [];
      const siteGroundElevationsM: Record<string, number> = {};

      for (let i = 0; i < activeRadars.length; i++) {
        if (this.isViewshedStale(requestId)) {
          this.postMessage({ type: 'CANCELLED', requestId, channel: 'viewshed' });
          return;
        }

        const radar = activeRadars[i];
        if (!radar) {
          continue;
        }

        this.postMessage({
          type: 'PROGRESS',
          requestId,
          channel: 'viewshed',
          stage: 'raycasting',
          completed: i,
          total: activeRadars.length,
        });

        const polarKey = buildPolarCacheKey(
          radar,
          target,
          demZoom,
          quality,
          atmosphere,
          threat,
          standoffJammer,
          selfProtectionJamming,
        );
        let polar = batchStats.errors === 0 ? this.getPolarCached(polarKey) : undefined;

        if (!polar) {
          const computed = computeRadarPolarViewshed(radar, target, sampler, {
            numRays: profile.numRays,
            numSteps: profile.numSteps,
            atmosphere,
            threat,
            standoffJammer,
            selfProtectionJamming,
            shouldCancel: () => this.isViewshedStale(requestId),
          });
          if (!computed) {
            this.postMessage({ type: 'CANCELLED', requestId, channel: 'viewshed' });
            return;
          }
          polar = computed;
          if (batchStats.errors === 0) {
            this.putPolarCached(polarKey, polar);
          }
        }

        polars.push(polar);
        siteGroundElevationsM[radar.id] = Math.round(polar.groundElevationM);
      }

      if (this.isViewshedStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'viewshed' });
        return;
      }

      this.postMessage({
        type: 'PROGRESS',
        requestId,
        channel: 'viewshed',
        stage: 'compositing',
        completed: 0,
        total: 1,
      });

      const composite = compositeViewsheds(polars, profile.maxDimension, () =>
        this.isViewshedStale(requestId),
      );
      if (!composite || this.isViewshedStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'viewshed' });
        return;
      }

      const bounds: OverlayCorners = composite.bounds
        ? [
            [composite.bounds.northWest.lng, composite.bounds.northWest.lat],
            [composite.bounds.northEast.lng, composite.bounds.northEast.lat],
            [composite.bounds.southEast.lng, composite.bounds.southEast.lat],
            [composite.bounds.southWest.lng, composite.bounds.southWest.lat],
          ]
        : EMPTY_CORNERS;

      const rgba = composite.rgba;
      const rgbaBuffer =
        rgba.byteOffset === 0 && rgba.byteLength === rgba.buffer.byteLength
          ? (rgba.buffer as ArrayBuffer)
          : rgba.slice().buffer;

      const stats: ViewshedStats = {
        activeRadarCount: activeRadars.length,
        demZoom,
        computeTimeMs: Math.round(nowMs() - startMs),
        tilesFetched: batchStats.fetched,
        tilesCached: batchStats.cached,
        tileErrors: batchStats.errors,
        coverageAreaKm2: Math.round(composite.coverageAreaKm2),
        overlapAreaKm2: Math.round(composite.overlapAreaKm2),
        brochureAreaKm2: Math.round(composite.brochureAreaKm2),
        coverageVsBrochurePct: Number(composite.coverageVsBrochurePct.toFixed(1)),
        siteGroundElevationsM,
      };

      this.postMessage(
        {
          type: 'VIEWSHED_RESULT',
          requestId,
          quality,
          width: composite.width,
          height: composite.height,
          bounds,
          rgbaBuffer,
          stats,
        },
        [rgbaBuffer],
      );
    } catch (error) {
      if (this.isViewshedStale(requestId)) {
        this.postMessage({ type: 'CANCELLED', requestId, channel: 'viewshed' });
        return;
      }
      const message = error instanceof Error ? error.message : 'Viewshed worker computation failed';
      this.postMessage({
        type: 'ERROR',
        requestId,
        channel: 'viewshed',
        message,
        recoverable: true,
      });
    }
  }
}
