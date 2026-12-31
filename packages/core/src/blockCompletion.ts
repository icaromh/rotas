import { isSegmentCompleted, type ActivitySegmentGrid } from './coverageMatcher';
import { haversineMeters } from './routeTimeline';

const METERS_PER_DEG_LAT = 111_320;
const MAX_BLOCK_AREA_M2 = 80_000; // ~8 ha cap (typical city block is 5,000–25,000 m²)
const MIN_BLOCK_AREA_M2 = 150;
const MAX_FACE_EDGES = 64;
const MIN_BOUNDARY_COMPLETION_RATIO = 0.95;
const MAX_UNCOMPLETED_BOUNDARY_EDGE_M = 15;

interface Vertex {
  key: string;
  lat: number;
  lng: number;
}

interface HalfEdge {
  id: number;
  u: string;
  v: string;
  edgeKey: string;
  angle: number;
  twin: number;
}

interface RoadEdgeInfo {
  edgeKey: string;
  uLat: number;
  uLng: number;
  vLat: number;
  vLng: number;
  lengthM: number;
}

function quantizeKey(lat: number, lng: number): string {
  return `${Math.round(lat * 1e5)},${Math.round(lng * 1e5)}`;
}

function makeUndirectedEdgeKey(k1: string, k2: string): string {
  return k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
}

/**
 * Computes signed area in m² (positive = CCW, negative = CW) using local equirectangular projection.
 */
function signedPolygonAreaMeters2(ring: { lat: number; lng: number }[]): number {
  if (ring.length < 3) return 0;
  let avgLat = 0;
  for (const p of ring) avgLat += p.lat;
  avgLat /= ring.length;
  const mLat = METERS_PER_DEG_LAT;
  const mLng = METERS_PER_DEG_LAT * Math.cos((avgLat * Math.PI) / 180);

  let area2 = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xj = ring[j].lng * mLng;
    const yj = ring[j].lat * mLat;
    const xi = ring[i].lng * mLng;
    const yi = ring[i].lat * mLat;
    area2 += xj * yi - xi * yj;
  }
  return area2 * 0.5;
}

function pointInRing(lat: number, lng: number, ring: { lat: number; lng: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].lng;
    const yi = ring[i].lat;
    const xj = ring[j].lng;
    const yj = ring[j].lat;
    const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Extracts minimal closed city-block polygons from a road graph (`elements`)
 * whose perimeter is completed (`completedSegmentKeys`) and which contain no
 * uncompleted interior walkable/rideable streets.
 */
export function findCompletedBlocks(
  elements: any[],
  completedSegmentKeys: Set<string>,
): GeoJSON.Feature<GeoJSON.Polygon>[] {
  if (completedSegmentKeys.size < 3) return [];

  const nodes = new Map<number, { lat: number; lon: number }>();
  for (const el of elements) {
    if (el?.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
      nodes.set(el.id, { lat: el.lat, lon: el.lon });
    }
  }

  const vertices = new Map<string, Vertex>();
  const edgesMap = new Map<string, RoadEdgeInfo>();

  for (const el of elements) {
    if (el?.type !== 'way' || !Array.isArray(el.nodes)) continue;
    for (let i = 0; i < el.nodes.length - 1; i++) {
      const posU = nodes.get(el.nodes[i]);
      const posV = nodes.get(el.nodes[i + 1]);
      if (!posU || !posV) continue;

      const ku = quantizeKey(posU.lat, posU.lon);
      const kv = quantizeKey(posV.lat, posV.lon);
      if (ku === kv) continue;

      if (!vertices.has(ku)) vertices.set(ku, { key: ku, lat: posU.lat, lng: posU.lon });
      if (!vertices.has(kv)) vertices.set(kv, { key: kv, lat: posV.lat, lng: posV.lon });

      const edgeKey = makeUndirectedEdgeKey(ku, kv);
      if (edgesMap.has(edgeKey)) continue;

      const uVert = vertices.get(ku)!;
      const vVert = vertices.get(kv)!;
      const lengthM = haversineMeters(
        { lat: uVert.lat, lng: uVert.lng },
        { lat: vVert.lat, lng: vVert.lng },
      );
      if (lengthM < 0.5) continue;

      edgesMap.set(edgeKey, {
        edgeKey,
        uLat: uVert.lat,
        uLng: uVert.lng,
        vLat: vVert.lat,
        vLng: vVert.lng,
        lengthM,
      });
    }
  }

  if (edgesMap.size < 3) return [];

  // Build half-edges and CCW-sorted adjacency lists per vertex
  const halfEdges: HalfEdge[] = [];
  const outgoing = new Map<string, number[]>();

  const addOutgoing = (vKey: string, heId: number) => {
    let list = outgoing.get(vKey);
    if (!list) {
      list = [];
      outgoing.set(vKey, list);
    }
    list.push(heId);
  };

  for (const edge of edgesMap.values()) {
    const ku = quantizeKey(edge.uLat, edge.uLng);
    const kv = quantizeKey(edge.vLat, edge.vLng);
    const cosLat = Math.cos(((edge.uLat + edge.vLat) * 0.5 * Math.PI) / 180);

    const idFwd = halfEdges.length;
    const idRev = idFwd + 1;

    halfEdges.push({
      id: idFwd,
      u: ku,
      v: kv,
      edgeKey: edge.edgeKey,
      angle: Math.atan2(edge.vLat - edge.uLat, (edge.vLng - edge.uLng) * cosLat),
      twin: idRev,
    });
    halfEdges.push({
      id: idRev,
      u: kv,
      v: ku,
      edgeKey: edge.edgeKey,
      angle: Math.atan2(edge.uLat - edge.vLat, (edge.uLng - edge.vLng) * cosLat),
      twin: idFwd,
    });

    addOutgoing(ku, idFwd);
    addOutgoing(kv, idRev);
  }

  const posInOutgoing = new Map<number, number>();
  for (const list of outgoing.values()) {
    list.sort((a, b) => halfEdges[a].angle - halfEdges[b].angle);
    for (let i = 0; i < list.length; i++) {
      posInOutgoing.set(list[i], i);
    }
  }

  // Index uncompleted edges into a ~220m 2D spatial grid so interior-street checks run in O(1)
  // per candidate block instead of O(CompletedFaces * UncompletedEdges) on dense city chunks.
  const UNCOMPLETED_CELL_DEG = 0.002;
  const uncompletedGrid = new Map<string, RoadEdgeInfo[]>();
  for (const e of edgesMap.values()) {
    if (completedSegmentKeys.has(e.edgeKey)) continue;
    const midLat = (e.uLat + e.vLat) * 0.5;
    const midLng = (e.uLng + e.vLng) * 0.5;
    const ck = `${Math.floor(midLat / UNCOMPLETED_CELL_DEG)},${Math.floor(midLng / UNCOMPLETED_CELL_DEG)}`;
    let bucket = uncompletedGrid.get(ck);
    if (!bucket) {
      bucket = [];
      uncompletedGrid.set(ck, bucket);
    }
    bucket.push(e);
  }

  const visited = new Uint8Array(halfEdges.length);
  const completedBlocks: GeoJSON.Feature<GeoJSON.Polygon>[] = [];

  for (let startId = 0; startId < halfEdges.length; startId++) {
    if (visited[startId]) continue;

    // Only start tracing faces from completed edges to skip unvisited regions fast
    if (!completedSegmentKeys.has(halfEdges[startId].edgeKey)) {
      visited[startId] = 1;
      continue;
    }

    const faceHalfEdges: HalfEdge[] = [];
    let currId = startId;
    let closed = false;

    for (let step = 0; step < MAX_FACE_EDGES; step++) {
      if (visited[currId]) break;
      visited[currId] = 1;
      const he = halfEdges[currId];
      faceHalfEdges.push(he);

      const adj = outgoing.get(he.v);
      if (!adj || adj.length === 0) break;
      const twinPos = posInOutgoing.get(he.twin);
      if (twinPos === undefined) break;

      // Next CCW face edge: previous outgoing edge from v relative to twin(u->v)
      const nextId = adj[(twinPos - 1 + adj.length) % adj.length];
      if (nextId === startId) {
        closed = true;
        break;
      }
      currId = nextId;
    }

    if (!closed || faceHalfEdges.length < 3) continue;

    const ringPts = faceHalfEdges.map((he) => vertices.get(he.u)!);
    const area = signedPolygonAreaMeters2(ringPts);
    if (area < MIN_BLOCK_AREA_M2 || area > MAX_BLOCK_AREA_M2) continue;

    // Check boundary completion
    let totalPerimeter = 0;
    let completedPerimeter = 0;
    let hasLongUncompletedEdge = false;
    const boundaryEdgeKeys = new Set<string>();

    for (const he of faceHalfEdges) {
      boundaryEdgeKeys.add(he.edgeKey);
      const info = edgesMap.get(he.edgeKey);
      if (!info) continue;
      totalPerimeter += info.lengthM;
      if (completedSegmentKeys.has(he.edgeKey)) {
        completedPerimeter += info.lengthM;
      } else if (info.lengthM > MAX_UNCOMPLETED_BOUNDARY_EDGE_M) {
        hasLongUncompletedEdge = true;
        break;
      }
    }

    if (
      hasLongUncompletedEdge ||
      totalPerimeter <= 0 ||
      completedPerimeter / totalPerimeter < MIN_BOUNDARY_COMPLETION_RATIO
    ) {
      continue;
    }

    // Ensure no uncompleted interior streets/paths lie inside this block
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const p of ringPts) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }

    let hasUncompletedInterior = false;
    const minCellLat = Math.floor(minLat / UNCOMPLETED_CELL_DEG);
    const maxCellLat = Math.floor(maxLat / UNCOMPLETED_CELL_DEG);
    const minCellLng = Math.floor(minLng / UNCOMPLETED_CELL_DEG);
    const maxCellLng = Math.floor(maxLng / UNCOMPLETED_CELL_DEG);

    outer: for (let cy = minCellLat; cy <= maxCellLat; cy++) {
      for (let cx = minCellLng; cx <= maxCellLng; cx++) {
        const bucket = uncompletedGrid.get(`${cy},${cx}`);
        if (!bucket) continue;
        for (const ue of bucket) {
          const midLat = (ue.uLat + ue.vLat) * 0.5;
          const midLng = (ue.uLng + ue.vLng) * 0.5;
          if (midLat < minLat || midLat > maxLat || midLng < minLng || midLng > maxLng) continue;
          if (boundaryEdgeKeys.has(ue.edgeKey)) continue;
          if (pointInRing(midLat, midLng, ringPts)) {
            hasUncompletedInterior = true;
            break outer;
          }
        }
      }
    }

    if (hasUncompletedInterior) continue;

    const coords: [number, number][] = ringPts.map((p) => [p.lng, p.lat]);
    coords.push([ringPts[0].lng, ringPts[0].lat]);

    completedBlocks.push({
      type: 'Feature',
      properties: { kind: 'block', areaM2: Math.round(area) },
      geometry: {
        type: 'Polygon',
        coordinates: [coords],
      },
    });
  }

  return completedBlocks;
}

/**
 * Convenience pipeline for background city coverage: matches each road segment in `elements`
 * against `activityGrid` (using the exact same `isSegmentCompleted` matcher as coverage),
 * runs `findCompletedBlocks`, and returns compact `[lng, lat][]` polygon rings.
 * Raw road segments are never retained after extraction.
 */
export function extractCompletedBlocksFromRoadData(
  elements: any[],
  activityGrid: ActivitySegmentGrid,
  toleranceMeters = 24,
): [number, number][][] {
  if (!Array.isArray(elements) || elements.length === 0 || activityGrid.segmentCount === 0) {
    return [];
  }

  const nodes = new Map<number, { lat: number; lon: number }>();
  for (const el of elements) {
    if (el?.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
      nodes.set(el.id, { lat: el.lat, lon: el.lon });
    }
  }

  const completedSegmentKeys = new Set<string>();
  for (const el of elements) {
    if (el?.type !== 'way' || !Array.isArray(el.nodes) || el.nodes.length < 2) continue;
    for (let i = 0; i < el.nodes.length - 1; i++) {
      const posU = nodes.get(el.nodes[i]);
      const posV = nodes.get(el.nodes[i + 1]);
      if (!posU || !posV) continue;

      const ku = quantizeKey(posU.lat, posU.lon);
      const kv = quantizeKey(posV.lat, posV.lon);
      if (ku === kv) continue;

      const edgeKey = makeUndirectedEdgeKey(ku, kv);
      if (completedSegmentKeys.has(edgeKey)) continue;

      if (
        isSegmentCompleted(posU.lat, posU.lon, posV.lat, posV.lon, activityGrid, toleranceMeters)
      ) {
        completedSegmentKeys.add(edgeKey);
      }
    }
  }

  if (completedSegmentKeys.size < 3) return [];

  const features = findCompletedBlocks(elements, completedSegmentKeys);
  const rings: [number, number][][] = [];
  for (const feat of features) {
    const ring = feat.geometry?.coordinates?.[0];
    if (Array.isArray(ring) && ring.length >= 4) {
      rings.push(ring as [number, number][]);
    }
  }
  return rings;
}
