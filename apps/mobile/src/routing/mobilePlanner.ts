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
}

export const MAX_PLAN_DISTANCE_KM = 20;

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
  const token = await getAuthToken();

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
      // Only send local activities when guest (logged-in users are loaded directly from D1 on the Worker)
      activityPaths: token ? undefined : activities.map((a) => a.coordinates),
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
  const token = await getAuthToken();

  const res = await requestBackendPlan(
    {
      requestType: 'polygon',
      mode: sport === 'run' ? 'walk' : sport,
      polygon,
      bufferMeters: prefs.bufferMeters,
      safety: prefs.safetyPreference,
      avoidCompleted: prefs.avoidCompleted,
      closeLoop: prefs.closeLoop,
      activityPaths: token ? undefined : activities.map((a) => a.coordinates),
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
  const token = await getAuthToken();

  const res = await requestBackendPlan(
    {
      requestType: 'navigate_ab',
      mode: sport === 'run' ? 'walk' : sport,
      startPoint: start,
      endPoint: destination,
      penaltyMultiplier: prefs.noveltyPenalty,
      activityPaths: token ? undefined : prefs.activities.map((a) => a.coordinates),
    },
    signal,
  );
  if (sport === 'run' && res.distanceKm > 0) {
    return { ...res, estimatedMinutes: Math.max(1, Math.round((res.distanceKm / 10) * 60)) };
  }
  return res;
}
