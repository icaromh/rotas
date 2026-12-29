import {
  buildNoveltyRoadGraph,
  solveOnNoveltyRoadGraph,
  type LocalActivity,
  type NoveltyRoadGraph,
} from '@rotas/core';
import { getAuthToken } from '../api/client';
import { API_BASE } from '../api/config';
import { useMobileStore } from '../store/useMobileStore';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface PlannedRouteResult {
  name: string;
  path: LatLngPoint[];
  distanceKm: number;
  estimatedMinutes: number;
  newKm: number;
  repeatKm: number;
  usedFootwayFallback?: boolean;
}

export interface RouteDebugSnapshot {
  timestamp: string;
  source: 'local_graph' | 'worker_plan';
  sport: 'walk' | 'run' | 'bike';
  mode: 'walk' | 'bike';
  safety: 'any' | 'safe' | 'strict';
  includeFootways: boolean;
  usedFootwayFallback: boolean;
  noveltyPenalty: number;
  avoidCompleted: boolean;
  waypoints: LatLngPoint[];
  bbox?: [number, number, number, number];
  graphStats?: {
    totalNodes: number;
    totalEdges: number;
    completedEdges: number;
    uncompletedEdges: number;
    clippedActivitySegments: number;
    clippedActivityPoints: number;
    hitActivityPointCap: boolean;
    totalLocalActivities: number;
  };
  result?: {
    distanceKm: number;
    newKm: number;
    repeatKm: number;
    estimatedMinutes: number;
    pathPoints: number;
  };
}

let lastRouteDebugSnapshot: RouteDebugSnapshot | null = null;

export function getLastRouteDebugSnapshot(): RouteDebugSnapshot | null {
  return lastRouteDebugSnapshot;
}

export const MAX_PLAN_DISTANCE_KM = 20;

const MAX_CLIENT_ACTIVITY_POINTS = 10_000;
const MAX_LOCAL_GRAPH_ACTIVITY_POINTS = 35_000;

interface CachedLocalNavGraph {
  key: string;
  bbox: [number, number, number, number]; // [minLat, minLng, maxLat, maxLng]
  graph: NoveltyRoadGraph;
  usedFootwayFallback: boolean;
  completedEdges: number;
  clippedActivitySegments: number;
  clippedActivityPoints: number;
  hitActivityPointCap: boolean;
}

let cachedLocalNavGraph: CachedLocalNavGraph | null = null;

function isPointsInsideBbox(
  points: LatLngPoint[],
  bbox: [number, number, number, number],
  innerMargin = 0.002,
): boolean {
  const [minLat, minLng, maxLat, maxLng] = bbox;
  for (const p of points) {
    if (
      p.lat < minLat + innerMargin ||
      p.lat > maxLat - innerMargin ||
      p.lng < minLng + innerMargin ||
      p.lng > maxLng - innerMargin
    ) {
      return false;
    }
  }
  return true;
}

async function fetchLocalRoadsForBbox(
  bbox: [number, number, number, number],
  mode: 'bike' | 'walk',
  safety: 'any' | 'safe' | 'strict',
  includeFootways: boolean,
  signal?: AbortSignal,
): Promise<{ elements?: any[] } | null> {
  try {
    const res = await fetch(`${API_BASE}/api/roads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Rotas-Client': 'mobile' },
      body: JSON.stringify({ bbox, mode, safety, includeFootways }),
      signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as { elements?: any[] };
  } catch (err) {
    if (signal?.aborted) throw new PlanCancelledError();
    return null;
  }
}

async function trySolveWaypointsLocally(
  points: LatLngPoint[],
  sport: 'walk' | 'run' | 'bike',
  signal?: AbortSignal,
): Promise<PlannedRouteResult | null> {
  if (points.length < 2) return null;

  let minLat = 90;
  let maxLat = -90;
  let minLng = 180;
  let maxLng = -180;
  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  // Keep local cached graph focused on neighborhood/city-district scale (<= ~3.5 km span)
  if (maxLat - minLat > 0.032 || maxLng - minLng > 0.042) {
    return null;
  }

  const prefs = useMobileStore.getState();
  const mode: 'bike' | 'walk' = sport === 'bike' ? 'bike' : 'walk';
  const safety: 'any' | 'safe' | 'strict' = mode === 'bike' ? prefs.safetyPreference : 'any';
  const cacheKey = `${mode}|${safety}|${prefs.includeFootways ? 1 : 0}|${prefs.activities.length}`;

  let entry = cachedLocalNavGraph;
  if (!entry || entry.key !== cacheKey || !isPointsInsideBbox(points, entry.bbox)) {
    const midLat = (minLat + maxLat) / 2;
    const midLng = (minLng + maxLng) / 2;
    const fetchBbox: [number, number, number, number] = [
      Math.min(minLat - 0.004, midLat - 0.014),
      Math.min(minLng - 0.005, midLng - 0.018),
      Math.max(maxLat + 0.004, midLat + 0.014),
      Math.max(maxLng + 0.005, midLng + 0.018),
    ];

    let usedFootwayFallback = false;
    let roadData = await fetchLocalRoadsForBbox(
      fetchBbox,
      mode,
      safety,
      prefs.includeFootways,
      signal,
    );
    const wayCount = (roadData?.elements || []).filter((e: any) => e.type === 'way').length;
    if (mode === 'walk' && !prefs.includeFootways && wayCount < 4) {
      const fb = await fetchLocalRoadsForBbox(fetchBbox, mode, safety, true, signal);
      if (fb && (fb.elements || []).length > 0) {
        roadData = fb;
        usedFootwayFallback = true;
      }
    }
    if (!roadData || !Array.isArray(roadData.elements) || roadData.elements.length < 4) {
      return null;
    }

    // Clip & spatially decimate local activities so all 2,000+ routes fit accurately into the on-device graph
    const clipped = clipActivitiesForBboxDetailed(
      prefs.activities,
      fetchBbox,
      MAX_LOCAL_GRAPH_ACTIVITY_POINTS,
    );
    const clippedLatLng: [number, number][][] = clipped.segments.map((line) =>
      line.map(([lng, lat]) => [lat, lng] as [number, number]),
    );
    const graph = buildNoveltyRoadGraph(roadData, mode, clippedLatLng);
    if (graph.edgeCount === 0) return null;

    let completedEdges = 0;
    for (const edges of graph.adj.values()) {
      for (const e of edges) {
        if (e.completed) completedEdges++;
      }
    }

    entry = {
      key: cacheKey,
      bbox: fetchBbox,
      graph,
      usedFootwayFallback,
      completedEdges,
      clippedActivitySegments: clipped.segments.length,
      clippedActivityPoints: clipped.pointCount,
      hitActivityPointCap: clipped.hitCap,
    };
    cachedLocalNavGraph = entry;
  }

  try {
    const stitchedPath: LatLngPoint[] = [];
    let totalKm = 0;
    let newKm = 0;
    let repeatKm = 0;

    for (let i = 0; i < points.length - 1; i++) {
      const leg = solveOnNoveltyRoadGraph(
        entry.graph,
        points[i],
        points[i + 1],
        prefs.noveltyPenalty,
      );
      if (leg.path.length < 1) return null;
      if (stitchedPath.length === 0) {
        stitchedPath.push(...leg.path);
      } else {
        const last = stitchedPath[stitchedPath.length - 1];
        const first = leg.path[0];
        const dup = Math.abs(last.lat - first.lat) < 1e-6 && Math.abs(last.lng - first.lng) < 1e-6;
        stitchedPath.push(...(dup ? leg.path.slice(1) : leg.path));
      }
      totalKm += leg.distanceKm;
      newKm += leg.newDistanceKm;
      repeatKm += leg.repeatedDistanceKm;
    }

    if (stitchedPath.length < 2) return null;
    const speedKmh = sport === 'bike' ? 16 : sport === 'run' ? 10 : 5;
    const result: PlannedRouteResult = {
      name: 'Novelty navigation',
      path: stitchedPath,
      distanceKm: totalKm,
      newKm,
      repeatKm,
      estimatedMinutes: Math.max(1, Math.round((totalKm / speedKmh) * 60)),
      usedFootwayFallback: entry.usedFootwayFallback,
    };
    lastRouteDebugSnapshot = {
      timestamp: new Date().toISOString(),
      source: 'local_graph',
      sport,
      mode,
      safety,
      includeFootways: prefs.includeFootways,
      usedFootwayFallback: entry.usedFootwayFallback,
      noveltyPenalty: prefs.noveltyPenalty,
      avoidCompleted: prefs.avoidCompleted,
      waypoints: points,
      bbox: entry.bbox,
      graphStats: {
        totalNodes: entry.graph.nodes.size,
        totalEdges: entry.graph.edgeCount,
        completedEdges: entry.completedEdges,
        uncompletedEdges: Math.max(0, entry.graph.edgeCount - entry.completedEdges),
        clippedActivitySegments: entry.clippedActivitySegments,
        clippedActivityPoints: entry.clippedActivityPoints,
        hitActivityPointCap: entry.hitActivityPointCap,
        totalLocalActivities: prefs.activities.length,
      },
      result: {
        distanceKm: Number(totalKm.toFixed(3)),
        newKm: Number(newKm.toFixed(3)),
        repeatKm: Number(repeatKm.toFixed(3)),
        estimatedMinutes: result.estimatedMinutes,
        pathPoints: stitchedPath.length,
      },
    };
    return result;
  } catch {
    // Disconnected or edge-case leg — let /api/plan fallback handle it cleanly
    return null;
  }
}

function clipActivitiesForBboxDetailed(
  activities: LocalActivity[],
  bbox: [number, number, number, number],
  maxPoints = MAX_CLIENT_ACTIVITY_POINTS,
): { segments: [number, number][][]; pointCount: number; hitCap: boolean } {
  const pad = 0.004;
  const minLat = bbox[0] - pad;
  const minLng = bbox[1] - pad;
  const maxLat = bbox[2] + pad;
  const maxLng = bbox[3] + pad;

  const out: [number, number][][] = [];
  let remaining = maxPoints;
  let pointCount = 0;
  let hitCap = false;
  // ~14m spatial decimation so dense 1Hz GPS recordings don't exhaust the point budget on 15 activities
  const minStepDeg = 0.00013;

  for (const act of activities) {
    if (remaining < 2) {
      hitCap = true;
      break;
    }
    const coords = act.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;

    let cur: [number, number][] = [];
    for (let i = 0; i < coords.length; i++) {
      if (remaining <= 0) {
        hitCap = true;
        break;
      }
      const pt = coords[i];
      const lng = pt[0];
      const lat = pt[1];
      const inside = lat >= minLat && lat <= maxLat && lng >= minLng && lng <= maxLng;
      if (inside) {
        if (cur.length === 0 && i > 0) {
          cur.push(coords[i - 1]);
          remaining--;
          pointCount++;
        }
        const prev = cur[cur.length - 1];
        if (
          !prev ||
          i === coords.length - 1 ||
          Math.abs(pt[0] - prev[0]) >= minStepDeg ||
          Math.abs(pt[1] - prev[1]) >= minStepDeg
        ) {
          cur.push(pt);
          remaining--;
          pointCount++;
        }
      } else if (cur.length > 0) {
        cur.push(pt);
        remaining--;
        pointCount++;
        if (cur.length >= 2) out.push(cur);
        cur = [];
      }
    }
    if (cur.length >= 2) out.push(cur);
  }
  return { segments: out, pointCount, hitCap };
}

/**
 * Clips local [lng, lat][] activities to the planning bbox [minLat, minLng, maxLat, maxLng]
 * on-device so POST /api/plan sends only tiny local segments and skips D1 scanning completely.
 */
function clipActivitiesForBbox(
  activities: LocalActivity[],
  bbox: [number, number, number, number],
): [number, number][][] {
  return clipActivitiesForBboxDetailed(activities, bbox, MAX_CLIENT_ACTIVITY_POINTS).segments;
}

export class PlanCancelledError extends Error {
  constructor() {
    super('Route planning cancelled.');
    this.name = 'PlanCancelledError';
  }
}

async function requestBackendPlan(
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<PlannedRouteResult> {
  const token = await getAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Rotas-Client': 'mobile',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort);
  const timer = setTimeout(() => controller.abort(), 35_000);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/plan`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
    if (signal?.aborted) {
      throw new PlanCancelledError();
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Route planning timed out. Try a smaller area or shorter distance.');
    }
    throw new Error('Could not reach Rotas planning server. Check your internet connection.');
  }
  clearTimeout(timer);
  signal?.removeEventListener('abort', onExternalAbort);

  const data = (await res.json().catch(() => ({}))) as Partial<PlannedRouteResult> & {
    error?: string;
  };
  if (!res.ok || !Array.isArray(data.path) || data.path.length < 2) {
    throw new Error(data.error || `Planning failed (HTTP ${res.status}).`);
  }

  return {
    name: data.name || 'Planned Route',
    path: data.path,
    distanceKm: data.distanceKm ?? 0,
    estimatedMinutes: data.estimatedMinutes ?? 1,
    newKm: data.newKm ?? 0,
    repeatKm: data.repeatKm ?? 0,
    usedFootwayFallback: Boolean(data.usedFootwayFallback),
  };
}

export async function generateGapFillRoute(options: {
  start: LatLngPoint;
  targetKm: number;
  sport: 'walk' | 'run' | 'bike';
  activities: LocalActivity[];
  signal?: AbortSignal;
}): Promise<PlannedRouteResult> {
  const { start, targetKm, sport, activities, signal } = options;
  if (targetKm > MAX_PLAN_DISTANCE_KM) {
    throw new Error(`Maximum route length is ${MAX_PLAN_DISTANCE_KM} km.`);
  }
  const prefs = useMobileStore.getState();
  const radiusKm = Math.max(0.35, Math.min(3.5, targetKm / 3.2));
  const latDeg = radiusKm / 111.32;
  const lngDeg = radiusKm / (111.32 * Math.max(0.1, Math.cos((start.lat * Math.PI) / 180)));
  const bbox: [number, number, number, number] = [
    start.lat - latDeg,
    start.lng - lngDeg,
    start.lat + latDeg,
    start.lng + lngDeg,
  ];

  const res = await requestBackendPlan(
    {
      requestType: 'gap_fill',
      mode: sport === 'run' ? 'walk' : sport,
      startPoint: start,
      targetDistanceKm: targetKm,
      bufferMeters: prefs.bufferMeters,
      safety: prefs.safetyPreference,
      avoidCompleted: prefs.avoidCompleted,
      closeLoop: prefs.closeLoop,
      includeFootways: prefs.includeFootways,
      activityPaths: prefs.avoidCompleted ? clipActivitiesForBbox(activities, bbox) : [],
    },
    signal,
  );
  if (sport === 'run' && res.distanceKm > 0) {
    return { ...res, estimatedMinutes: Math.max(1, Math.round((res.distanceKm / 10) * 60)) };
  }
  return res;
}

export async function generateAreaRoute(options: {
  polygon: LatLngPoint[];
  sport: 'walk' | 'run' | 'bike';
  activities: LocalActivity[];
  signal?: AbortSignal;
}): Promise<PlannedRouteResult> {
  const { polygon, sport, activities, signal } = options;
  if (polygon.length < 3) {
    throw new Error('Tap at least 3 points on the map to define an area.');
  }
  const prefs = useMobileStore.getState();
  let minLat = 90;
  let maxLat = -90;
  let minLng = 180;
  let maxLng = -180;
  for (const p of polygon) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }

  const res = await requestBackendPlan(
    {
      requestType: 'polygon',
      mode: sport === 'run' ? 'walk' : sport,
      polygon,
      bufferMeters: prefs.bufferMeters,
      safety: prefs.safetyPreference,
      avoidCompleted: prefs.avoidCompleted,
      closeLoop: prefs.closeLoop,
      includeFootways: prefs.includeFootways,
      activityPaths: prefs.avoidCompleted
        ? clipActivitiesForBbox(activities, [minLat, minLng, maxLat, maxLng])
        : [],
    },
    signal,
  );
  if (sport === 'run' && res.distanceKm > 0) {
    return { ...res, estimatedMinutes: Math.max(1, Math.round((res.distanceKm / 10) * 60)) };
  }
  return res;
}

export async function generateNavigationRoute(options: {
  start: LatLngPoint;
  destination: LatLngPoint;
  sport: 'walk' | 'run' | 'bike';
  signal?: AbortSignal;
}): Promise<PlannedRouteResult> {
  const { start, destination, sport, signal } = options;

  // Fast path: reuse cached local neighborhood road graph (~2-5ms, zero server round-trips on subsequent taps!)
  const localRes = await trySolveWaypointsLocally([start, destination], sport, signal);
  if (localRes) return localRes;

  const prefs = useMobileStore.getState();
  const pad = 0.008;
  const bbox: [number, number, number, number] = [
    Math.min(start.lat, destination.lat) - pad,
    Math.min(start.lng, destination.lng) - pad,
    Math.max(start.lat, destination.lat) + pad,
    Math.max(start.lng, destination.lng) + pad,
  ];

  const res = await requestBackendPlan(
    {
      requestType: 'navigate_ab',
      mode: sport === 'run' ? 'walk' : sport,
      startPoint: start,
      endPoint: destination,
      penaltyMultiplier: prefs.noveltyPenalty,
      includeFootways: prefs.includeFootways,
      activityPaths: clipActivitiesForBbox(prefs.activities, bbox),
    },
    signal,
  );
  if (sport === 'run' && res.distanceKm > 0) {
    return { ...res, estimatedMinutes: Math.max(1, Math.round((res.distanceKm / 10) * 60)) };
  }
  return res;
}

export async function generateMultiWaypointRoute(options: {
  waypoints: LatLngPoint[];
  sport: 'walk' | 'run' | 'bike';
  closeLoop?: boolean;
  signal?: AbortSignal;
}): Promise<PlannedRouteResult> {
  const { waypoints, sport, closeLoop = false, signal } = options;
  if (waypoints.length < 2) {
    throw new Error('Add at least 2 waypoints to build a route.');
  }
  const prefs = useMobileStore.getState();
  const effectiveWaypoints =
    closeLoop && waypoints.length >= 2 ? [...waypoints, waypoints[0]] : waypoints;

  // Fast path: solve all legs locally on the cached neighborhood road graph (~3-8ms total)
  const localRes = await trySolveWaypointsLocally(effectiveWaypoints, sport, signal);
  if (localRes) return localRes;

  let minLat = 90;
  let maxLat = -90;
  let minLng = 180;
  let maxLng = -180;
  for (const p of effectiveWaypoints) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  const pad = 0.008;
  const bbox: [number, number, number, number] = [
    minLat - pad,
    minLng - pad,
    maxLat + pad,
    maxLng + pad,
  ];

  const res = await requestBackendPlan(
    {
      requestType: 'navigate_ab',
      mode: sport === 'run' ? 'walk' : sport,
      startPoint: effectiveWaypoints[0],
      endPoint: effectiveWaypoints[effectiveWaypoints.length - 1],
      waypoints: effectiveWaypoints,
      penaltyMultiplier: prefs.noveltyPenalty,
      includeFootways: prefs.includeFootways,
      activityPaths: clipActivitiesForBbox(prefs.activities, bbox),
    },
    signal,
  );
  if (sport === 'run' && res.distanceKm > 0) {
    return { ...res, estimatedMinutes: Math.max(1, Math.round((res.distanceKm / 10) * 60)) };
  }
  return res;
}
