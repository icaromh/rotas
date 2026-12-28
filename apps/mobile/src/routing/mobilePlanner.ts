import type { LocalActivity } from '@rotas/core';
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

export const MAX_PLAN_DISTANCE_KM = 20;

const MAX_CLIENT_ACTIVITY_POINTS = 10_000;

/**
 * Clips local [lng, lat][] activities to the planning bbox [minLat, minLng, maxLat, maxLng]
 * on-device so POST /api/plan sends only tiny local segments and skips D1 scanning completely.
 */
function clipActivitiesForBbox(
  activities: LocalActivity[],
  bbox: [number, number, number, number],
): [number, number][][] {
  const pad = 0.004;
  const minLat = bbox[0] - pad;
  const minLng = bbox[1] - pad;
  const maxLat = bbox[2] + pad;
  const maxLng = bbox[3] + pad;

  const out: [number, number][][] = [];
  let remaining = MAX_CLIENT_ACTIVITY_POINTS;

  for (const act of activities) {
    if (remaining < 2) break;
    const coords = act.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;

    let cur: [number, number][] = [];
    for (let i = 0; i < coords.length && remaining > 0; i++) {
      const pt = coords[i];
      const lng = pt[0];
      const lat = pt[1];
      const inside = lat >= minLat && lat <= maxLat && lng >= minLng && lng <= maxLng;
      if (inside) {
        if (cur.length === 0 && i > 0) {
          cur.push(coords[i - 1]);
          remaining--;
        }
        cur.push(pt);
        remaining--;
      } else if (cur.length > 0) {
        cur.push(pt);
        remaining--;
        if (cur.length >= 2) out.push(cur);
        cur = [];
      }
    }
    if (cur.length >= 2) out.push(cur);
  }
  return out;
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
