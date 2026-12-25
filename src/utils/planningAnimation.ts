export interface LatLng {
  lat: number;
  lng: number;
}

export interface StreetSegment {
  id: number;
  a: [number, number]; // [lng, lat]
  b: [number, number]; // [lng, lat]
  nodeA: number;
  nodeB: number;
}

export interface PlanningGraph {
  segments: StreetSegment[];
  /** nodeId -> indices into `segments` */
  adj: Map<number, number[]>;
}

/**
 * Ray-casting point-in-polygon check.
 */
export function pointInPolygon(lat: number, lng: number, polygon: LatLng[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].lng;
    const yi = polygon[i].lat;
    const xj = polygon[j].lng;
    const yj = polygon[j].lat;
    const intersect =
      yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Extracts real street segments strictly inside `polygon` from Overpass/Overture road data
 * and builds a lightweight node adjacency index for animated route-exploration probes.
 */
export function buildPlanningGraph(
  roadData: { elements?: any[] } | null | undefined,
  polygon: LatLng[]
): PlanningGraph {
  const segments: StreetSegment[] = [];
  const adj = new Map<number, number[]>();
  const elements = roadData?.elements;
  if (!Array.isArray(elements) || polygon.length < 3) {
    return { segments, adj };
  }

  const nodes = new Map<number, [number, number]>();
  for (const el of elements) {
    if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
      nodes.set(el.id, [el.lon, el.lat]);
    }
  }

  const seen = new Set<string>();
  const addAdj = (nodeId: number, segIdx: number) => {
    let list = adj.get(nodeId);
    if (!list) {
      list = [];
      adj.set(nodeId, list);
    }
    list.push(segIdx);
  };

  for (const el of elements) {
    if (el.type !== 'way' || !Array.isArray(el.nodes)) continue;
    for (let i = 0; i < el.nodes.length - 1; i++) {
      const u = el.nodes[i];
      const v = el.nodes[i + 1];
      const key = u < v ? `${u}:${v}` : `${v}:${u}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const posU = nodes.get(u);
      const posV = nodes.get(v);
      if (!posU || !posV) continue;

      const midLng = (posU[0] + posV[0]) * 0.5;
      const midLat = (posU[1] + posV[1]) * 0.5;
      if (!pointInPolygon(midLat, midLng, polygon)) continue;

      const idx = segments.length;
      segments.push({ id: idx, a: posU, b: posV, nodeA: u, nodeB: v });
      addAdj(u, idx);
      addAdj(v, idx);
    }
  }

  return { segments, adj };
}

/**
 * Clips a horizontal scan line at `lat` to the interior of `polygon`, returning
 * `[lngStart, lat] -> [lngEnd, lat]` intervals strictly inside the polygon.
 */
export function clipHorizontalScanToPolygon(
  polygon: LatLng[],
  lat: number
): [[number, number], [number, number]][] {
  if (polygon.length < 3) return [];
  const xs: number[] = [];

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const y1 = polygon[j].lat;
    const y2 = polygon[i].lat;
    if ((y1 <= lat && y2 > lat) || (y2 <= lat && y1 > lat)) {
      const t = (lat - y1) / (y2 - y1);
      xs.push(polygon[j].lng + t * (polygon[i].lng - polygon[j].lng));
    }
  }

  xs.sort((a, b) => a - b);
  const intervals: [[number, number], [number, number]][] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) {
    intervals.push([
      [xs[i], lat],
      [xs[i + 1], lat],
    ]);
  }
  return intervals;
}

/**
 * Builds the GeoJSON FeatureCollection for the polygon-clipped scanning beam (Phase 1).
 */
export function buildScanBeamFC(polygon: LatLng[], phase01: number): GeoJSON.FeatureCollection {
  if (polygon.length < 3) {
    return { type: 'FeatureCollection', features: [] };
  }

  let minLat = 90;
  let maxLat = -90;
  for (const p of polygon) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
  }

  // Ping-pong sweep smoothly up & down inside the polygon
  const tri = phase01 <= 0.5 ? phase01 * 2 : (1 - phase01) * 2;
  const lat = minLat + (maxLat - minLat) * (0.04 + tri * 0.92);
  const intervals = clipHorizontalScanToPolygon(polygon, lat);

  const ring = [...polygon.map((p) => [p.lng, p.lat]), [polygon[0].lng, polygon[0].lat]];
  const features: GeoJSON.Feature[] = [
    {
      type: 'Feature',
      properties: { kind: 'area' },
      geometry: { type: 'Polygon', coordinates: [ring] },
    },
  ];

  for (const [start, end] of intervals) {
    features.push({
      type: 'Feature',
      properties: { kind: 'beam' },
      geometry: { type: 'LineString', coordinates: [start, end] },
    });
  }

  return { type: 'FeatureCollection', features };
}

export interface ProbeRunner {
  currentNode: number;
  prevSegIdx: number;
  trail: [number, number][];
}

export function createProbeRunners(graph: PlanningGraph, count = 6): ProbeRunner[] {
  if (graph.segments.length === 0) return [];
  const runners: ProbeRunner[] = [];
  const stride = Math.max(1, Math.floor(graph.segments.length / count));

  for (let i = 0; i < count; i++) {
    const seg = graph.segments[(i * stride) % graph.segments.length];
    runners.push({
      currentNode: seg.nodeB,
      prevSegIdx: seg.id,
      trail: [seg.a, seg.b],
    });
  }
  return runners;
}

/**
 * Advances each explorer probe by one connected street segment inside the polygon
 * and returns a GeoJSON FeatureCollection of live candidate route trails + glowing heads.
 */
export function stepProbeRunners(
  graph: PlanningGraph,
  runners: ProbeRunner[],
  maxTrailPoints = 10
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  if (graph.segments.length === 0 || runners.length === 0) {
    return { type: 'FeatureCollection', features };
  }

  for (const r of runners) {
    const neighbors = graph.adj.get(r.currentNode) || [];
    let chosenIdx = -1;

    if (neighbors.length > 0) {
      // Prefer not immediately backtracking unless at a dead-end
      const forward = neighbors.filter((idx) => idx !== r.prevSegIdx);
      const pool = forward.length > 0 ? forward : neighbors;
      chosenIdx = pool[Math.floor(Math.random() * pool.length)];
    }

    if (chosenIdx === -1) {
      // Respawn on a fresh street inside the polygon
      const fresh = graph.segments[Math.floor(Math.random() * graph.segments.length)];
      r.currentNode = fresh.nodeB;
      r.prevSegIdx = fresh.id;
      r.trail = [fresh.a, fresh.b];
    } else {
      const seg = graph.segments[chosenIdx];
      const nextNode = seg.nodeA === r.currentNode ? seg.nodeB : seg.nodeA;
      const nextCoord = seg.nodeA === r.currentNode ? seg.b : seg.a;
      r.currentNode = nextNode;
      r.prevSegIdx = chosenIdx;
      r.trail.push(nextCoord);
      if (r.trail.length > maxTrailPoints) {
        r.trail.shift();
      }
    }

    if (r.trail.length >= 2) {
      features.push({
        type: 'Feature',
        properties: { kind: 'trail' },
        geometry: { type: 'LineString', coordinates: [...r.trail] },
      });
    }
    const head = r.trail[r.trail.length - 1];
    if (head) {
      features.push({
        type: 'Feature',
        properties: { kind: 'head' },
        geometry: { type: 'Point', coordinates: head },
      });
    }
  }

  return { type: 'FeatureCollection', features };
}

export function buildPlanningNetworkFC(graph: PlanningGraph): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: graph.segments.map((s) => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: [s.a, s.b] },
    })),
  };
}
