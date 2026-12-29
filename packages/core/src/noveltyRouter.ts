import { haversineMeters } from './routeTimeline';
import { buildActivitySegmentGrid, isSegmentCompleted } from './coverageMatcher';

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

  // Snap start and end to nearest connected graph nodes
  let startNode = -1;
  let endNode = -1;
  let bestStartDist = Infinity;
  let bestEndDist = Infinity;

  for (const nodeId of adj.keys()) {
    const pos = nodes.get(nodeId);
    if (!pos) continue;
    const ds = haversineMeters(start, pos);
    if (ds < bestStartDist) {
      bestStartDist = ds;
      startNode = nodeId;
    }
    const de = haversineMeters(end, pos);
    if (de < bestEndDist) {
      bestEndDist = de;
      endNode = nodeId;
    }
  }

  if (startNode === -1 || endNode === -1) {
    throw new Error('Could not snap start or destination to the street network.');
  }
  if (startNode === endNode) {
    const pos = nodes.get(startNode)!;
    return { path: [pos], distanceKm: 0, newDistanceKm: 0, repeatedDistanceKm: 0 };
  }

  const distMap = new Map<number, number>();
  const prevNode = new Map<number, number>();
  const prevEdge = new Map<number, DirectedEdge>();
  const heap = new MinHeap();

  distMap.set(startNode, 0);
  heap.push(startNode, 0);

  const effPenalty = Math.max(1, penaltyMultiplier);

  while (heap.size > 0) {
    const curr = heap.pop()!;
    if (curr.node === endNode) break;
    if (curr.dist > (distMap.get(curr.node) ?? Infinity)) continue;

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

  if (!prevNode.has(endNode)) {
    throw new Error('No connected street path found between start and destination.');
  }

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
