import { haversineMeters } from './routeTimeline';
import { buildActivitySegmentGrid, isSegmentCompleted } from './coverageMatcher';

export interface ClippedActivitiesResult {
  segments: [number, number][][];
  pointCount: number;
  hitCap: boolean;
}

/**
 * Clips `[lng, lat][]` activities to a `[minLat, minLng, maxLat, maxLng]` bbox,
 * spatially decimates dense GPS points (~14 m), and deduplicates repeated street
 * traversals (~12 m undirected cell pairs) so hundreds of repeated commute tracks
 * never evict older explored streets from the novelty graph.
 */
export function clipAndDedupeActivitiesForBbox(
  activities: { coordinates: [number, number][] }[],
  bbox: [number, number, number, number],
  maxPoints = 120_000,
): ClippedActivitiesResult {
  const pad = 0.004;
  const minLat = bbox[0] - pad;
  const minLng = bbox[1] - pad;
  const maxLat = bbox[2] + pad;
  const maxLng = bbox[3] + pad;

  const out: [number, number][][] = [];
  const seenEdges = new Set<string>();
  let remaining = maxPoints;
  let pointCount = 0;
  let hitCap = false;
  const minStepDeg = 0.00013; // ~14m

  const edgeKey = (a: [number, number], b: [number, number]): string => {
    const aLat = Math.round(a[1] * 9000);
    const aLng = Math.round(a[0] * 7000);
    const bLat = Math.round(b[1] * 9000);
    const bLng = Math.round(b[0] * 7000);
    if (aLat < bLat || (aLat === bLat && aLng <= bLng)) {
      return `${aLat}:${aLng}|${bLat}:${bLng}`;
    }
    return `${bLat}:${bLng}|${aLat}:${aLng}`;
  };

  for (const act of activities) {
    if (remaining < 2) {
      hitCap = true;
      break;
    }
    const coords = act.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;

    let cur: [number, number][] = [];
    let lastKept: [number, number] | null = null;

    const flush = () => {
      if (cur.length >= 2) out.push(cur);
      cur = [];
    };

    for (let i = 0; i < coords.length; i++) {
      if (remaining <= 0) {
        hitCap = true;
        break;
      }
      const pt = coords[i];
      const lng = pt[0];
      const lat = pt[1];
      const inside = lat >= minLat && lat <= maxLat && lng >= minLng && lng <= maxLng;

      if (!inside) {
        if (lastKept) {
          const k = edgeKey(lastKept, pt);
          if (!seenEdges.has(k)) {
            seenEdges.add(k);
            if (cur.length === 0) {
              cur.push(lastKept);
              remaining--;
              pointCount++;
            }
            cur.push(pt);
            remaining--;
            pointCount++;
          }
          flush();
          lastKept = null;
        }
        continue;
      }

      if (!lastKept) {
        const entry = i > 0 ? coords[i - 1] : pt;
        lastKept = entry;
        if (entry === pt) continue;
      }

      const isLast = i === coords.length - 1;
      if (
        !isLast &&
        Math.abs(pt[0] - lastKept[0]) < minStepDeg &&
        Math.abs(pt[1] - lastKept[1]) < minStepDeg
      ) {
        continue;
      }

      const k = edgeKey(lastKept, pt);
      if (seenEdges.has(k)) {
        flush();
      } else {
        seenEdges.add(k);
        if (cur.length === 0) {
          cur.push(lastKept);
          remaining--;
          pointCount++;
        }
        cur.push(pt);
        remaining--;
        pointCount++;
      }
      lastKept = pt;
    }

    flush();
  }

  return { segments: out, pointCount, hitCap };
}

export interface NoveltyLatLng {
  lat: number;
  lng: number;
}

export interface NoveltyRouteInput {
  overpassData: { elements?: any[] };
  start: NoveltyLatLng;
  end: NoveltyLatLng;
  mode: 'bike' | 'walk';
  /** Polylines in [lat, lng][] order matching buildActivitySegmentGrid */
  activityPaths?: [number, number][][];
  /** Multiplier applied to already-completed street lengths (e.g. 2 = subtle, 5 = balanced, 10 = max new) */
  penaltyMultiplier?: number;
}

export interface NoveltyRouteResult {
  path: NoveltyLatLng[];
  distanceKm: number;
  newDistanceKm: number;
  repeatedDistanceKm: number;
}

interface DirectedEdge {
  to: number;
  lengthMeters: number;
  completed: boolean;
}

export interface NoveltyRoadGraph {
  nodes: Map<number, NoveltyLatLng>;
  adj: Map<number, DirectedEdge[]>;
  edgeCount: number;
}

class MinHeap {
  private heap: { node: number; dist: number }[] = [];

  get size(): number {
    return this.heap.length;
  }

  push(node: number, dist: number): void {
    this.heap.push({ node, dist });
    let i = this.heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.heap[parent].dist <= this.heap[i].dist) break;
      const tmp = this.heap[parent];
      this.heap[parent] = this.heap[i];
      this.heap[i] = tmp;
      i = parent;
    }
  }

  pop(): { node: number; dist: number } | undefined {
    if (this.heap.length === 0) return undefined;
    const top = this.heap[0];
    const last = this.heap.pop()!;
    if (this.heap.length > 0) {
      this.heap[0] = last;
      let i = 0;
      const n = this.heap.length;
      while (true) {
        const l = i * 2 + 1;
        const r = i * 2 + 2;
        let smallest = i;
        if (l < n && this.heap[l].dist < this.heap[smallest].dist) smallest = l;
        if (r < n && this.heap[r].dist < this.heap[smallest].dist) smallest = r;
        if (smallest === i) break;
        const tmp = this.heap[i];
        this.heap[i] = this.heap[smallest];
        this.heap[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  }
}

/**
 * Builds a reusable directed street graph with pre-computed `completed` flags so multiple
 * A -> B -> C -> D waypoint legs can be solved locally in <5 ms with zero redundant fetches.
 */
export function buildNoveltyRoadGraph(
  overpassData: { elements?: any[] },
  mode: 'bike' | 'walk',
  activityPaths: [number, number][][] = [],
): NoveltyRoadGraph {
  const elements = overpassData?.elements || [];
  const nodes = new Map<number, NoveltyLatLng>();
  for (const el of elements) {
    if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
      nodes.set(el.id, { lat: el.lat, lng: el.lon });
    }
  }

  const activityGrid = activityPaths.length > 0 ? buildActivitySegmentGrid(activityPaths) : null;

  const adj = new Map<number, DirectedEdge[]>();
  let edgeCount = 0;
  const addEdge = (from: number, to: number, lengthMeters: number, completed: boolean) => {
    let list = adj.get(from);
    if (!list) {
      list = [];
      adj.set(from, list);
    }
    list.push({ to, lengthMeters, completed });
    edgeCount++;
  };

  for (const el of elements) {
    if (el.type !== 'way' || !Array.isArray(el.nodes) || el.nodes.length < 2) continue;
    const tags = el.tags || {};
    const oneway = mode === 'bike' ? tags.oneway : undefined;
    const isForwardOnly = oneway === 'yes' || oneway === '1' || oneway === 'true';
    const isBackwardOnly = oneway === '-1';

    for (let i = 0; i < el.nodes.length - 1; i++) {
      const u = el.nodes[i];
      const v = el.nodes[i + 1];
      const posU = nodes.get(u);
      const posV = nodes.get(v);
      if (!posU || !posV) continue;

      const dist = haversineMeters(posU, posV);
      if (dist <= 0) continue;

      const completed =
        activityGrid !== null &&
        isSegmentCompleted(posU.lat, posU.lng, posV.lat, posV.lng, activityGrid, 15);

      if (!isBackwardOnly) addEdge(u, v, dist, completed);
      if (!isForwardOnly) addEdge(v, u, dist, completed);
    }
  }

  return { nodes, adj, edgeCount };
}

/**
 * Runs Min-Heap novelty Dijkstra on an already-built `NoveltyRoadGraph`.
 */
export function solveOnNoveltyRoadGraph(
  graph: NoveltyRoadGraph,
  start: NoveltyLatLng,
  end: NoveltyLatLng,
  penaltyMultiplier = 5,
): NoveltyRouteResult {
  const { nodes, adj } = graph;
  if (adj.size === 0) {
    throw new Error('No routable streets found between start and destination.');
  }

  // Collect top-K nearest candidate nodes for both start and destination so a nearby
  // disconnected courtyard, bike-lane stub, or one-way source/sink never causes a false
  // "No connected street path found" failure (especially in directed `bike` mode).
  // Cap snap radius to 35% of straight-line distance (35m..120m) so start and destination
  // never snap across a disconnected gap into each other's island.
  const straightDistM = haversineMeters(start, end);
  const MAX_SNAP_CANDIDATES = 16;
  const MAX_SNAP_RADIUS_M = Math.min(120, Math.max(35, straightDistM * 0.35));

  const startCandidates: Array<{ node: number; dist: number }> = [];
  const endCandidates: Array<{ node: number; dist: number }> = [];
  let closestStart: { node: number; dist: number } | null = null;
  let closestEnd: { node: number; dist: number } | null = null;

  const insertTopK = (
    list: Array<{ node: number; dist: number }>,
    item: { node: number; dist: number },
  ) => {
    if (list.length < MAX_SNAP_CANDIDATES) {
      list.push(item);
      list.sort((a, b) => a.dist - b.dist);
    } else if (item.dist < list[list.length - 1].dist) {
      list[list.length - 1] = item;
      list.sort((a, b) => a.dist - b.dist);
    }
  };

  for (const nodeId of adj.keys()) {
    const pos = nodes.get(nodeId);
    if (!pos) continue;
    const ds = haversineMeters(start, pos);
    if (!closestStart || ds < closestStart.dist) closestStart = { node: nodeId, dist: ds };
    if (ds <= MAX_SNAP_RADIUS_M) insertTopK(startCandidates, { node: nodeId, dist: ds });
  }

  for (const [nodeId, pos] of nodes.entries()) {
    const de = haversineMeters(end, pos);
    if (!closestEnd || de < closestEnd.dist) closestEnd = { node: nodeId, dist: de };
    if (de <= MAX_SNAP_RADIUS_M) insertTopK(endCandidates, { node: nodeId, dist: de });
  }

  if (startCandidates.length === 0 && closestStart) startCandidates.push(closestStart);
  if (endCandidates.length === 0 && closestEnd) endCandidates.push(closestEnd);

  if (startCandidates.length === 0 || endCandidates.length === 0) {
    throw new Error('Could not snap start or destination to the street network.');
  }
  if (startCandidates[0].node === endCandidates[0].node && startCandidates[0].dist < 40) {
    const pos = nodes.get(startCandidates[0].node)!;
    return { path: [pos], distanceKm: 0, newDistanceKm: 0, repeatedDistanceKm: 0 };
  }

  const endTargetDist = new Map<number, number>();
  for (const c of endCandidates) endTargetDist.set(c.node, c.dist);

  const distMap = new Map<number, number>();
  const prevNode = new Map<number, number>();
  const prevEdge = new Map<number, DirectedEdge>();
  const heap = new MinHeap();

  // Seed multi-source Dijkstra with snap distance bias so closer valid nodes always win
  const SNAP_WEIGHT = 3;
  for (const c of startCandidates) {
    const initCost = c.dist * SNAP_WEIGHT;
    if (initCost < (distMap.get(c.node) ?? Infinity)) {
      distMap.set(c.node, initCost);
      heap.push(c.node, initCost);
    }
  }

  const effPenalty = Math.max(1, penaltyMultiplier);
  let bestEndNode = -1;
  let bestEndScore = Infinity;

  while (heap.size > 0) {
    const curr = heap.pop()!;
    if (curr.dist >= bestEndScore) break;
    if (curr.dist > (distMap.get(curr.node) ?? Infinity)) continue;

    const endSnapDist = endTargetDist.get(curr.node);
    if (endSnapDist !== undefined && (prevNode.has(curr.node) || straightDistM <= 50)) {
      const score = curr.dist + endSnapDist * SNAP_WEIGHT;
      if (score < bestEndScore) {
        bestEndScore = score;
        bestEndNode = curr.node;
      }
    }

    const edges = adj.get(curr.node);
    if (!edges) continue;

    for (const edge of edges) {
      const weight = edge.completed ? edge.lengthMeters * effPenalty : edge.lengthMeters;
      const nextDist = curr.dist + weight;
      if (nextDist < (distMap.get(edge.to) ?? Infinity)) {
        distMap.set(edge.to, nextDist);
        prevNode.set(edge.to, curr.node);
        prevEdge.set(edge.to, edge);
        heap.push(edge.to, nextDist);
      }
    }
  }

  if (bestEndNode === -1) {
    throw new Error('No connected street path found between start and destination.');
  }

  const endNode = bestEndNode;

  const nodeChain: number[] = [];
  let totalMeters = 0;
  let newMeters = 0;
  let repeatedMeters = 0;

  let cursor: number | undefined = endNode;
  while (cursor !== undefined) {
    nodeChain.push(cursor);
    const edge = prevEdge.get(cursor);
    if (edge) {
      totalMeters += edge.lengthMeters;
      if (edge.completed) {
        repeatedMeters += edge.lengthMeters;
      } else {
        newMeters += edge.lengthMeters;
      }
    }
    cursor = prevNode.get(cursor);
  }

  nodeChain.reverse();
  const path = nodeChain.map((id) => nodes.get(id)).filter((p): p is NoveltyLatLng => Boolean(p));

  return {
    path,
    distanceKm: totalMeters / 1000,
    newDistanceKm: newMeters / 1000,
    repeatedDistanceKm: repeatedMeters / 1000,
  };
}

/**
 * Computes a point-to-point route from `start` to `end` that strongly prefers
 * unexplored streets by penalizing already-completed segments by `penaltyMultiplier`.
 */
export function solveNoveltyNavigation(input: NoveltyRouteInput): NoveltyRouteResult {
  const graph = buildNoveltyRoadGraph(input.overpassData, input.mode, input.activityPaths ?? []);
  return solveOnNoveltyRoadGraph(graph, input.start, input.end, input.penaltyMultiplier ?? 5);
}
