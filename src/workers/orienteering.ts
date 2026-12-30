import {
  computeBearing,
  turnAngleDeg,
  type BaseEdge,
  type CustomMultiGraph,
} from './optimizer.worker';

export interface OrienteeringResult {
  path: { lat: number; lng: number }[];
  totalDistanceMeters: number;
  newDistanceMeters: number;
  repeatedDistanceMeters: number;
}

interface DirectedChoice {
  to: string;
  dist: number;
  id: string;
  isCompleted: boolean;
  contraflow: boolean;
  outBearing: number | null;
  geometry?: { lat: number; lon: number }[];
}

function haversineSimple(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371e3;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function computeReverseDistances(
  startNode: string,
  revAdj: Map<string, { from: string; dist: number; cost: number; edge: DirectedChoice }[]>,
): {
  distToStart: Map<string, number>;
  nextToStart: Map<string, { to: string; edge: DirectedChoice }>;
} {
  const distToStart = new Map<string, number>();
  const costToStart = new Map<string, number>();
  const nextToStart = new Map<string, { to: string; edge: DirectedChoice }>();

  costToStart.set(startNode, 0);
  distToStart.set(startNode, 0);

  // Simple priority queue via sorted array / binary heap
  const heap: { key: number; node: string }[] = [{ key: 0, node: startNode }];
  const push = (key: number, node: string) => {
    heap.push({ key, node });
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p].key <= heap[i].key) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let i = 0;
      const n = heap.length;
      while (true) {
        let s = i;
        const l = 2 * i + 1;
        const r = 2 * i + 2;
        if (l < n && heap[l].key < heap[s].key) s = l;
        if (r < n && heap[r].key < heap[s].key) s = r;
        if (s === i) break;
        [heap[i], heap[s]] = [heap[s], heap[i]];
        i = s;
      }
    }
    return top;
  };

  while (heap.length > 0) {
    const { key: c, node: u } = pop();
    if (c > (costToStart.get(u) ?? Infinity)) continue;
    const dU = distToStart.get(u) ?? 0;

    for (const incoming of revAdj.get(u) || []) {
      const altCost = c + incoming.cost;
      if (altCost < (costToStart.get(incoming.from) ?? Infinity)) {
        costToStart.set(incoming.from, altCost);
        distToStart.set(incoming.from, dU + incoming.dist);
        nextToStart.set(incoming.from, { to: u, edge: incoming.edge });
        push(altCost, incoming.from);
      }
    }
  }

  return { distToStart, nextToStart };
}

/**
 * Multi-start Arc Orienteering solver: finds a closed loop starting and ending at
 * the nearest node to `startPoint` that maximizes newly-covered (uncompleted) street
 * distance while staying within `targetDistanceMeters`.
 */
export function solveArcOrienteering(
  nodes: Map<number, any>,
  sccGraph: CustomMultiGraph,
  edges: BaseEdge[],
  startPoint: { lat: number; lng: number },
  targetDistanceMeters: number,
  mode: string,
  closeLoop = true,
): OrienteeringResult {
  if (sccGraph.order === 0 || edges.length === 0) {
    return { path: [], totalDistanceMeters: 0, newDistanceMeters: 0, repeatedDistanceMeters: 0 };
  }

  // 1. Snap startPoint to nearest node in sccGraph
  let startNode = sccGraph.nodes()[0];
  let bestSnapDist = Infinity;
  sccGraph.forEachNode((n) => {
    const pos = sccGraph.getNodeAttributes(n) || nodes.get(Number(n));
    if (!pos) return;
    const d = haversineSimple(startPoint.lat, startPoint.lng, pos.lat, pos.lon);
    if (d < bestSnapDist) {
      bestSnapDist = d;
      startNode = n;
    }
  });

  // 2. Build forward and reverse adjacency lists
  const fwdAdj = new Map<string, DirectedChoice[]>();
  const revAdj = new Map<
    string,
    { from: string; dist: number; cost: number; edge: DirectedChoice }[]
  >();
  sccGraph.forEachNode((n) => {
    fwdAdj.set(n, []);
    revAdj.set(n, []);
  });

  for (const e of edges) {
    if (!sccGraph.hasNode(e.u) || !sccGraph.hasNode(e.v)) continue;
    const posU = sccGraph.getNodeAttributes(e.u) || nodes.get(Number(e.u));
    const posV = sccGraph.getNodeAttributes(e.v) || nodes.get(Number(e.v));
    const fwdFirst = e.geometry?.[0] || posV;
    const revGeom = e.geometry ? [...e.geometry].reverse() : undefined;
    const revFirst = revGeom?.[0] || posU;

    const fwdChoice: DirectedChoice = {
      to: e.v,
      dist: e.dist,
      id: e.id,
      isCompleted: Boolean(e.isCompleted),
      contraflow: false,
      outBearing:
        posU && fwdFirst ? computeBearing(posU.lat, posU.lon, fwdFirst.lat, fwdFirst.lon) : null,
      geometry: e.geometry,
    };
    fwdAdj.get(e.u)!.push(fwdChoice);
    revAdj.get(e.v)!.push({ from: e.u, dist: e.dist, cost: e.dist, edge: fwdChoice });

    const isContra = Boolean(e.isOneway && mode === 'bike');
    const revChoice: DirectedChoice = {
      to: e.u,
      dist: e.dist,
      id: e.id,
      isCompleted: Boolean(e.isCompleted),
      contraflow: isContra,
      outBearing:
        posV && revFirst ? computeBearing(posV.lat, posV.lon, revFirst.lat, revFirst.lon) : null,
      geometry: revGeom,
    };
    fwdAdj.get(e.v)!.push(revChoice);
    revAdj.get(e.u)!.push({
      from: e.v,
      dist: e.dist,
      cost: isContra ? e.dist * 2000 : e.dist,
      edge: revChoice,
    });
  }

  const { distToStart, nextToStart } = computeReverseDistances(startNode, revAdj);

  // Deterministic pseudo-random generator for reproducible multi-start exploration
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const NUM_RESTARTS = 16;
  const maxBudget = targetDistanceMeters * 1.05;

  let bestRun: {
    steps: { from: string; edge: DirectedChoice }[];
    totalDist: number;
    newDist: number;
  } | null = null;

  for (let run = 0; run < NUM_RESTARTS; run++) {
    const preferredHeading = (run / NUM_RESTARTS) * 360;
    const visitedIds = new Set<string>();
    const steps: { from: string; edge: DirectedChoice }[] = [];
    let curr = startNode;
    let totalDist = 0;
    let newDist = 0;
    let prevBearing: number | null = preferredHeading;

    for (let iter = 0; iter < 1500; iter++) {
      const candidates = fwdAdj.get(curr) || [];
      let bestChoice: DirectedChoice | null = null;
      let bestScore = -Infinity;

      for (const c of candidates) {
        const retDist = closeLoop ? distToStart.get(c.to) : 0;
        if (retDist === undefined) continue;
        if (totalDist + c.dist + retDist > maxBudget) continue;

        const isNewUnvisited = !c.isCompleted && !visitedIds.has(c.id);
        const isFreshTransit = c.isCompleted && !visitedIds.has(c.id);

        let score = 0;
        if (c.contraflow) {
          score -= 100_000;
        }
        if (isNewUnvisited) {
          score += 1000 + c.dist * 1.8;
        } else if (isFreshTransit) {
          score += 40;
        } else {
          score -= 400;
        }

        // Turn smoothness bonus
        if (prevBearing !== null && c.outBearing !== null) {
          const turn = turnAngleDeg(prevBearing, c.outBearing);
          if (turn > 150) {
            score -= 250;
          } else {
            score -= turn * 1.2;
          }
        }

        // Small randomized exploration tie-breaker across restarts
        score += (rand() - 0.5) * 180;

        if (score > bestScore) {
          bestScore = score;
          bestChoice = c;
        }
      }

      if (!bestChoice) break;

      steps.push({ from: curr, edge: bestChoice });
      totalDist += bestChoice.dist;
      if (!bestChoice.isCompleted && !visitedIds.has(bestChoice.id)) {
        newDist += bestChoice.dist;
      }
      visitedIds.add(bestChoice.id);
      prevBearing = bestChoice.outBearing;
      curr = bestChoice.to;

      // Stop expanding if we're close to budget and can't add much more
      const remToHome = closeLoop ? (distToStart.get(curr) ?? 0) : 0;
      if (totalDist + remToHome >= targetDistanceMeters * 0.96) {
        break;
      }
    }

    // Close the loop back to startNode via shortest return path (only when closeLoop is true)
    if (closeLoop) {
      let guard = 0;
      while (curr !== startNode && guard++ < 500) {
        const ret = nextToStart.get(curr);
        if (!ret) break;
        steps.push({ from: curr, edge: ret.edge });
        totalDist += ret.edge.dist;
        if (!ret.edge.isCompleted && !visitedIds.has(ret.edge.id)) {
          newDist += ret.edge.dist;
        }
        visitedIds.add(ret.edge.id);
        curr = ret.to;
      }
    }

    if ((!closeLoop || curr === startNode) && steps.length > 0) {
      if (
        !bestRun ||
        newDist > bestRun.newDist ||
        (Math.abs(newDist - bestRun.newDist) < 10 &&
          Math.abs(totalDist - targetDistanceMeters) <
            Math.abs(bestRun.totalDist - targetDistanceMeters))
      ) {
        bestRun = { steps, totalDist, newDist };
      }
    }
  }

  if (!bestRun) {
    return { path: [], totalDistanceMeters: 0, newDistanceMeters: 0, repeatedDistanceMeters: 0 };
  }

  // Unpack super-edge geometries into polyline points
  const path: { lat: number; lng: number }[] = [];
  const startPos = sccGraph.getNodeAttributes(startNode) || nodes.get(Number(startNode));
  if (startPos) path.push({ lat: startPos.lat, lng: startPos.lon });

  for (const step of bestRun.steps) {
    if (Array.isArray(step.edge.geometry)) {
      for (const pt of step.edge.geometry) {
        path.push({ lat: pt.lat, lng: pt.lon });
      }
    }
    const toPos = sccGraph.getNodeAttributes(step.edge.to) || nodes.get(Number(step.edge.to));
    if (toPos) path.push({ lat: toPos.lat, lng: toPos.lon });
  }

  return {
    path,
    totalDistanceMeters: bestRun.totalDist,
    newDistanceMeters: bestRun.newDist,
    repeatedDistanceMeters: Math.max(0, bestRun.totalDist - bestRun.newDist),
  };
}
