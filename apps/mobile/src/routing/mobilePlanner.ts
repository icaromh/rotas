import type { LocalActivity } from '@rotas/core';
import { getAuthToken } from '../api/client';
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
}

export const MAX_PLAN_DISTANCE_KM = 20;

const API_BASE = (process.env.EXPO_PUBLIC_API_BASE_URL || 'https://rotas.cc').replace(/\/$/, '');

async function requestBackendPlan(payload: Record<string, unknown>): Promise<PlannedRouteResult> {
  const token = await getAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Rotas-Client': 'mobile',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const controller = new AbortController();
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
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Route planning timed out. Try a smaller area or shorter distance.');
    }
    throw new Error('Could not reach Rotas planning server. Check your internet connection.');
  }
  clearTimeout(timer);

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
  };
}

export async function generateGapFillRoute(options: {
  start: LatLngPoint;
  targetKm: number;
  sport: 'walk' | 'bike';
  activities: LocalActivity[];
}): Promise<PlannedRouteResult> {
  const { start, targetKm, sport, activities } = options;
  if (targetKm > MAX_PLAN_DISTANCE_KM) {
    throw new Error(`Maximum route length is ${MAX_PLAN_DISTANCE_KM} km.`);
  }
  const prefs = useMobileStore.getState();
  const token = await getAuthToken();

  return requestBackendPlan({
    requestType: 'gap_fill',
    mode: sport,
    startPoint: start,
    targetDistanceKm: targetKm,
    bufferMeters: prefs.bufferMeters,
    safety: prefs.safetyPreference,
    avoidCompleted: prefs.avoidCompleted,
    closeLoop: prefs.closeLoop,
    // Only send local activities when guest (logged-in users are loaded directly from D1 on the Worker)
    activityPaths: token ? undefined : activities.map((a) => a.coordinates),
  });
}

export async function generateAreaRoute(options: {
  polygon: LatLngPoint[];
  sport: 'walk' | 'bike';
  activities: LocalActivity[];
}): Promise<PlannedRouteResult> {
  const { polygon, sport, activities } = options;
  if (polygon.length < 3) {
    throw new Error('Tap at least 3 points on the map to define an area.');
  }
  const prefs = useMobileStore.getState();
  const token = await getAuthToken();

  return requestBackendPlan({
    requestType: 'polygon',
    mode: sport,
    polygon,
    bufferMeters: prefs.bufferMeters,
    safety: prefs.safetyPreference,
    avoidCompleted: prefs.avoidCompleted,
    closeLoop: prefs.closeLoop,
    activityPaths: token ? undefined : activities.map((a) => a.coordinates),
  });
}

export async function generateNavigationRoute(options: {
  start: LatLngPoint;
  destination: LatLngPoint;
  sport: 'walk' | 'bike';
}): Promise<PlannedRouteResult> {
  const { start, destination, sport } = options;
  const prefs = useMobileStore.getState();
  const token = await getAuthToken();

  return requestBackendPlan({
    requestType: 'navigate_ab',
    mode: sport,
    startPoint: start,
    endPoint: destination,
    penaltyMultiplier: 5,
    activityPaths: token ? undefined : prefs.activities.map((a) => a.coordinates),
  });
}
