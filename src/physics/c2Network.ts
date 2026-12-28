import { RADAR_PRESETS } from '../data/radarPresets';
import type { GeoPoint, RadarSite } from '../types/domain';
import { haversineDistanceMeters } from './radarMath';

export const DEFAULT_C2_DATALINK_RANGE_KM = 280;
export const C2_SEAD_MAX_PROXIMITY_KM = 260;

export interface C2DatalinkEdge {
  readonly fromId: string;
  readonly toId: string;
  readonly from: GeoPoint;
  readonly to: GeoPoint;
  readonly kind: 'c2_relay' | 'c2_sensor' | 'c2_sam';
  readonly distanceKm: number;
}

export interface IaccsConnectivityResult {
  /** True when >= 1 enabled `iaccs_c2` node exists; false preserves abstract M8–M11 IACCS. */
  readonly explicitC2Mode: boolean;
  /** Active, non-suppressed C2 node IDs. */
  readonly survivingC2Ids: ReadonlySet<string>;
  /** For each radar/SAM ID, the component ID(s) of surviving C2 subnetworks it is linked to. */
  readonly radarToComponents: ReadonlyMap<string, ReadonlySet<number>>;
  /** Undirected datalink edges for MapLibre & GeoJSON visualization. */
  readonly edges: readonly C2DatalinkEdge[];
}

export function isC2Node(radar: RadarSite): boolean {
  return RADAR_PRESETS[radar.presetId].category === 'c2';
}

export function getC2DatalinkRangeKm(node: RadarSite): number {
  const range = node.datalinkRangeKm ?? RADAR_PRESETS[node.presetId].datalinkRangeKm ?? DEFAULT_C2_DATALINK_RANGE_KM;
  return Math.max(0, Number.isFinite(range) ? range : DEFAULT_C2_DATALINK_RANGE_KM);
}

/**
 * Pure datalink connectivity graph solver for explicit `iaccs_c2` C2 / Relay Nodes.
 *
 * - When **0** enabled `iaccs_c2` nodes exist in `radars`: `explicitC2Mode = false`
 *   (zero-regression abstract theatre IACCS identical to M8–M11).
 * - When **>= 1** enabled `iaccs_c2` nodes exist: builds connected components across surviving
 *   C2 nodes (supporting multi-hop C2 <-> C2 relays) and links any enabled sensor/SAM within
 *   `datalinkRangeKm` (default 280 km) of a surviving C2 node.
 */
export function evaluateIaccsConnectivity(
  radars: readonly RadarSite[],
  suppressedNodeIds?: ReadonlySet<string>,
): IaccsConnectivityResult {
  const allEnabledC2 = radars.filter((r) => r.enabled && isC2Node(r));
  if (allEnabledC2.length === 0) {
    return {
      explicitC2Mode: false,
      survivingC2Ids: new Set<string>(),
      radarToComponents: new Map<string, ReadonlySet<number>>(),
      edges: [],
    };
  }

  const survivingC2 = allEnabledC2.filter((c2) => !suppressedNodeIds?.has(c2.id));
  const survivingC2Ids = new Set<string>(survivingC2.map((c2) => c2.id));
  const edges: C2DatalinkEdge[] = [];

  // Build C2 <-> C2 adjacency list for multi-hop relay chains
  const adj = new Map<string, string[]>();
  for (const node of survivingC2) {
    adj.set(node.id, []);
  }
  for (let i = 0; i < survivingC2.length; i++) {
    const a = survivingC2[i]!;
    const rangeA = getC2DatalinkRangeKm(a);
    for (let j = i + 1; j < survivingC2.length; j++) {
      const b = survivingC2[j]!;
      const rangeB = getC2DatalinkRangeKm(b);
      const distKm = haversineDistanceMeters(a.position, b.position) / 1000;
      if (distKm <= Math.max(rangeA, rangeB)) {
        adj.get(a.id)!.push(b.id);
        adj.get(b.id)!.push(a.id);
        edges.push({
          fromId: a.id,
          toId: b.id,
          from: a.position,
          to: b.position,
          kind: 'c2_relay',
          distanceKm: Number(distKm.toFixed(1)),
        });
      }
    }
  }

  // BFS to assign each surviving C2 node to a connected component ID
  const c2Component = new Map<string, number>();
  let nextComp = 0;
  for (const node of survivingC2) {
    if (c2Component.has(node.id)) continue;
    const compId = nextComp++;
    const queue: string[] = [node.id];
    c2Component.set(node.id, compId);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const nxt of adj.get(cur) ?? []) {
        if (!c2Component.has(nxt)) {
          c2Component.set(nxt, compId);
          queue.push(nxt);
        }
      }
    }
  }

  // Link enabled non-C2 radars/SAMs to surviving C2 components within datalinkRangeKm
  const radarToComponents = new Map<string, Set<number>>();
  for (const radar of radars) {
    if (!radar.enabled || isC2Node(radar)) continue;
    const cat = RADAR_PRESETS[radar.presetId].category;
    const kind: C2DatalinkEdge['kind'] =
      cat === 'ewr' || cat === 'airborne' ? 'c2_sensor' : 'c2_sam';

    for (const c2 of survivingC2) {
      const distKm = haversineDistanceMeters(c2.position, radar.position) / 1000;
      if (distKm <= getC2DatalinkRangeKm(c2)) {
        const compId = c2Component.get(c2.id)!;
        let comps = radarToComponents.get(radar.id);
        if (!comps) {
          comps = new Set<number>();
          radarToComponents.set(radar.id, comps);
        }
        comps.add(compId);
        edges.push({
          fromId: c2.id,
          toId: radar.id,
          from: c2.position,
          to: radar.position,
          kind,
          distanceKm: Number(distKm.toFixed(1)),
        });
      }
    }
  }

  return {
    explicitC2Mode: true,
    survivingC2Ids,
    radarToComponents,
    edges,
  };
}

/**
 * Returns true if `samId` can receive IACCS Engage-on-Remote / EMCON Ambush cueing from
 * at least one sensor in `cueingSensorIds` under the current C2 connectivity graph.
 */
export function canSamReceiveRemoteCue(
  connectivity: IaccsConnectivityResult,
  samId: string,
  cueingSensorIds: readonly string[],
): boolean {
  if (cueingSensorIds.length === 0) {
    return false;
  }
  if (!connectivity.explicitC2Mode) {
    return true;
  }
  const samComps = connectivity.radarToComponents.get(samId);
  if (!samComps || samComps.size === 0) {
    return false;
  }
  for (const sensorId of cueingSensorIds) {
    if (sensorId === samId) continue;
    const sensorComps = connectivity.radarToComponents.get(sensorId);
    if (!sensorComps) continue;
    for (const comp of samComps) {
      if (sensorComps.has(comp)) {
        return true;
      }
    }
  }
  return false;
}
