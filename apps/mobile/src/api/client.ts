import * as SecureStore from 'expo-secure-store';
import type { BboxTuple, LocalActivity } from '@rotas/core';
import { API_BASE } from './config';
import {
  loadAllPrefs,
  loadLocalActivities,
  loadPendingActivities,
  markActivitiesSynced,
  saveLocalActivities,
  savePref,
} from '../storage/db';

const TOKEN_KEY = 'rotas_bearer_token';
const USER_KEY = 'rotas_cached_user';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

let cachedToken: string | null = null;
let cachedUser: AuthUser | null = null;

export async function getAuthToken(): Promise<string | null> {
  if (cachedToken) return cachedToken;
  cachedToken = await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
  return cachedToken;
}

export async function setAuthToken(token: string | null): Promise<void> {
  cachedToken = token;
  if (token) {
    await SecureStore.setItemAsync(TOKEN_KEY, token);
  } else {
    await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => {});
  }
}

export async function getCachedUser(): Promise<AuthUser | null> {
  if (cachedUser) return cachedUser;
  const raw = await SecureStore.getItemAsync(USER_KEY).catch(() => null);
  if (!raw) return null;
  try {
    cachedUser = JSON.parse(raw) as AuthUser;
    return cachedUser;
  } catch {
    return null;
  }
}

export async function setCachedUser(user: AuthUser | null): Promise<void> {
  cachedUser = user;
  if (user) {
    await SecureStore.setItemAsync(USER_KEY, JSON.stringify(user));
  } else {
    await SecureStore.deleteItemAsync(USER_KEY).catch(() => {});
  }
}

async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await getAuthToken();
  const headers = new Headers(init.headers);
  headers.set('X-Rotas-Client', 'mobile');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(`${API_BASE}${path}`, { ...init, headers });
}

export async function fetchCurrentUser(): Promise<AuthUser | null> {
  const token = await getAuthToken();
  if (!token) return null;
  try {
    const res = await apiFetch('/api/auth/me');
    if (res.status === 401 || res.status === 403) {
      await setAuthToken(null);
      await setCachedUser(null);
      return null;
    }
    if (!res.ok) {
      // Transient server error — keep offline cached session
      return await getCachedUser();
    }
    const data = (await res.json()) as { user: AuthUser | null };
    if (!data.user) {
      await setAuthToken(null);
      await setCachedUser(null);
      return null;
    }
    await setCachedUser(data.user);
    return data.user;
  } catch {
    // Offline / network error — keep cached session
    return await getCachedUser();
  }
}

export async function loginWithEmail(email: string, password: string): Promise<AuthUser> {
  const res = await apiFetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = (await res.json()) as { user?: AuthUser; token?: string; error?: string };
  if (!res.ok || !data.user) {
    throw new Error(data.error || 'Login failed.');
  }
  if (data.token) await setAuthToken(data.token);
  await setCachedUser(data.user);
  return data.user;
}

export async function registerWithEmail(
  name: string,
  email: string,
  password: string,
): Promise<AuthUser> {
  const res = await apiFetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });
  const data = (await res.json()) as { user?: AuthUser; token?: string; error?: string };
  if (!res.ok || !data.user) {
    throw new Error(data.error || 'Registration failed.');
  }
  if (data.token) await setAuthToken(data.token);
  await setCachedUser(data.user);
  return data.user;
}

export async function logoutMobile(): Promise<void> {
  await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  await setAuthToken(null);
  await setCachedUser(null);
  await savePref('lastCloudSyncServerTime', '').catch(() => {});
}

const DOWNLOAD_BATCH_SIZE = 40;
const DELTA_SYNC_OVERLAP_MS = 5_000;

export async function fetchCloudActivityManifest(
  since?: string,
): Promise<{ ids: string[]; serverTime?: string }> {
  const qs = since
    ? `/api/activities?ids_only=1&since=${encodeURIComponent(since)}`
    : '/api/activities?ids_only=1';
  const res = await apiFetch(qs);
  if (!res.ok) throw new Error('Failed to load cloud activity manifest.');
  const data = (await res.json()) as { ids?: string[]; serverTime?: string };
  return {
    ids: Array.isArray(data.ids) ? data.ids : [],
    serverTime: typeof data.serverTime === 'string' ? data.serverTime : undefined,
  };
}

export async function fetchCloudActivityIds(since?: string): Promise<string[]> {
  const manifest = await fetchCloudActivityManifest(since);
  return manifest.ids;
}

export async function fetchCloudActivitiesBatch(ids: string[]): Promise<LocalActivity[]> {
  if (ids.length === 0) return [];
  const res = await apiFetch('/api/activities/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
  if (!res.ok) throw new Error('Failed to load cloud activities batch.');
  const data = (await res.json()) as { activities?: any[] };
  return (data.activities || []).map((a) => ({
    id: a.id,
    name: a.name,
    sport: a.sport,
    importedAt: a.startedAt || new Date().toISOString(),
    coordinates: a.coordinates,
    syncStatus: 'synced' as const,
  }));
}

export async function fetchCloudActivities(): Promise<LocalActivity[]> {
  const ids = await fetchCloudActivityIds();
  const out: LocalActivity[] = [];
  for (let i = 0; i < ids.length; i += DOWNLOAD_BATCH_SIZE) {
    const chunk = await fetchCloudActivitiesBatch(ids.slice(i, i + DOWNLOAD_BATCH_SIZE));
    out.push(...chunk);
  }
  return out;
}

export async function uploadActivities(activities: LocalActivity[]): Promise<number> {
  if (activities.length === 0) return 0;
  let saved = 0;
  for (let i = 0; i < activities.length; i += 25) {
    const chunk = activities.slice(i, i + 25).map((a) => ({
      id: a.id,
      name: a.name,
      sport: a.sport || 'walk',
      startedAt: a.importedAt,
      coordinates: a.coordinates,
    }));
    const res = await apiFetch('/api/activities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activities: chunk }),
    });
    if (!res.ok) throw new Error('Failed to upload activities.');
    const data = (await res.json()) as { savedCount?: number };
    saved += data.savedCount ?? chunk.length;
  }
  return saved;
}

export async function syncPendingActivitiesToCloud(): Promise<{
  syncedCount: number;
  remainingCount: number;
}> {
  const pending = await loadPendingActivities();
  if (pending.length === 0) return { syncedCount: 0, remainingCount: 0 };
  const token = await getAuthToken();
  if (!token) return { syncedCount: 0, remainingCount: pending.length };

  try {
    await uploadActivities(pending);
    await markActivitiesSynced(pending.map((a) => a.id));
    await savePref('lastCloudSyncAt', new Date().toISOString()).catch(() => {});
    return { syncedCount: pending.length, remainingCount: 0 };
  } catch {
    return { syncedCount: 0, remainingCount: pending.length };
  }
}

export async function refreshAndCacheActivities(options?: {
  forceFull?: boolean;
}): Promise<LocalActivity[]> {
  await syncPendingActivitiesToCloud();
  const local = await loadLocalActivities();
  const localIds = new Set(local.map((a) => a.id));

  // Incremental delta sync: when local SQLite already has cached activities and a server
  // cursor, pass &since= (with a 5s overlap for SQLite second-granularity timestamps) so D1
  // scans only newly created rows instead of the entire user manifest on every app open.
  let sinceCursor: string | undefined;
  if (!options?.forceFull && local.length > 0) {
    const prefs = await loadAllPrefs().catch(() => ({}) as Record<string, string>);
    const savedServerTime = prefs.lastCloudSyncServerTime;
    const parsedMs = savedServerTime ? Date.parse(savedServerTime) : NaN;
    if (Number.isFinite(parsedMs)) {
      sinceCursor = new Date(Math.max(0, parsedMs - DELTA_SYNC_OVERLAP_MS)).toISOString();
    }
  }

  const manifest = await fetchCloudActivityManifest(sinceCursor);
  const missingIds = manifest.ids.filter((id) => !localIds.has(id));
  const nextServerTime = manifest.serverTime || new Date().toISOString();

  if (missingIds.length === 0) {
    await savePref('lastCloudSyncServerTime', nextServerTime).catch(() => {});
    await savePref('lastCloudSyncAt', new Date().toISOString()).catch(() => {});
    return local;
  }

  for (let i = 0; i < missingIds.length; i += DOWNLOAD_BATCH_SIZE) {
    const batchIds = missingIds.slice(i, i + DOWNLOAD_BATCH_SIZE);
    const batch = await fetchCloudActivitiesBatch(batchIds);
    if (batch.length > 0) {
      await saveLocalActivities(batch, 'synced');
    }
  }

  await savePref('lastCloudSyncServerTime', nextServerTime).catch(() => {});
  await savePref('lastCloudSyncAt', new Date().toISOString()).catch(() => {});
  return loadLocalActivities();
}

export async function fetchRoadNetworkBbox(
  bbox: BboxTuple,
  mode: 'bike' | 'walk',
  safety: 'any' | 'safe' | 'strict' = 'any',
): Promise<{ elements: any[] }> {
  const res = await apiFetch('/api/roads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bbox, mode, safety }),
  });
  if (!res.ok) return { elements: [] };
  return (await res.json()) as { elements: any[] };
}

export async function fetchCloudCoverage(): Promise<any[]> {
  const res = await apiFetch('/api/coverage');
  if (!res.ok) return [];
  const data = (await res.json()) as { progress?: any[] };
  return data.progress || [];
}

export async function recomputeCloudCoverage(): Promise<any[]> {
  const res = await apiFetch('/api/coverage/recompute', { method: 'POST' });
  if (!res.ok) return [];
  const data = (await res.json()) as { progress?: any[] };
  return data.progress || [];
}

export async function saveCloudCoverage(items: any[]): Promise<void> {
  if (items.length === 0) return;
  await apiFetch('/api/coverage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });
}

export interface LiveTrackSessionInfo {
  token: string;
  shareUrl: string;
  expiresAt: string;
}

export async function createLiveTrackSession(params: {
  sport: 'bike' | 'walk' | 'run';
  routeName?: string | null;
  lat?: number;
  lng?: number;
}): Promise<LiveTrackSessionInfo> {
  const res = await apiFetch('/api/live-track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as Partial<LiveTrackSessionInfo> & { error?: string };
  if (!res.ok || !data.token || !data.shareUrl) {
    throw new Error(data.error || 'Could not start live tracking.');
  }
  return {
    token: data.token,
    shareUrl: data.shareUrl,
    expiresAt: data.expiresAt || '',
  };
}

export async function updateLiveTrackSession(
  token: string,
  payload: {
    lat?: number;
    lng?: number;
    distanceKm: number;
    elapsedSec: number;
    isPaused: boolean;
    trail: [number, number][];
  },
): Promise<void> {
  await apiFetch(`/api/live-track/${encodeURIComponent(token)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).catch(() => {});
}

export async function revokeLiveTrackSession(token: string): Promise<void> {
  await apiFetch(`/api/live-track/${encodeURIComponent(token)}`, {
    method: 'DELETE',
  }).catch(() => {});
}

export async function deleteCloudActivity(id: string): Promise<void> {
  const token = await getAuthToken();
  if (!token || !id) return;
  await apiFetch(`/api/activities?id=${encodeURIComponent(id)}`, {
    method: 'DELETE',
  }).catch(() => {});
}

export interface CloudGamificationState {
  questXp: number;
  claimedQuests: Record<string, string[]>;
  streakFreezes: number;
}

export async function fetchCloudGamificationState(): Promise<CloudGamificationState | null> {
  const token = await getAuthToken();
  if (!token) return null;
  try {
    const res = await apiFetch('/api/gamification');
    if (!res.ok) return null;
    const data = (await res.json()) as { state?: Partial<CloudGamificationState> };
    if (!data.state) return null;
    return {
      questXp: typeof data.state.questXp === 'number' ? Math.max(0, data.state.questXp) : 0,
      claimedQuests:
        data.state.claimedQuests && typeof data.state.claimedQuests === 'object'
          ? data.state.claimedQuests
          : {},
      streakFreezes:
        typeof data.state.streakFreezes === 'number' ? Math.max(0, data.state.streakFreezes) : 0,
    };
  } catch {
    return null;
  }
}

export async function saveCloudGamificationState(
  state: CloudGamificationState,
): Promise<CloudGamificationState | null> {
  const token = await getAuthToken();
  if (!token) return null;
  try {
    const res = await apiFetch('/api/gamification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { state?: CloudGamificationState };
    return data.state ?? null;
  } catch {
    return null;
  }
}

export interface StravaStatus {
  configured: boolean;
  connected: boolean;
  athleteId: number | null;
  connectedAt: string | null;
}

export async function fetchStravaStatus(): Promise<StravaStatus> {
  const res = await apiFetch('/api/strava/status');
  if (!res.ok) {
    return { configured: false, connected: false, athleteId: null, connectedAt: null };
  }
  const data = (await res.json()) as Partial<StravaStatus>;
  return {
    configured: Boolean(data.configured),
    connected: Boolean(data.connected),
    athleteId: typeof data.athleteId === 'number' ? data.athleteId : null,
    connectedAt: typeof data.connectedAt === 'string' ? data.connectedAt : null,
  };
}

export async function fetchStravaConnectUrl(): Promise<string> {
  const res = await apiFetch('/api/strava/connect?platform=mobile&format=json');
  const data = (await res.json()) as { url?: string; error?: string };
  if (!res.ok || !data.url) {
    throw new Error(data.error || 'Could not start Strava connection.');
  }
  return data.url;
}

export async function disconnectStrava(): Promise<void> {
  const res = await apiFetch('/api/strava/disconnect', { method: 'POST' });
  if (!res.ok) {
    throw new Error('Could not disconnect Strava.');
  }
}

export interface StravaBackfillPageResult {
  page: number;
  fetched: number;
  imported: number;
  skippedNoGps: number;
  hasMore: boolean;
  rateLimited?: boolean;
  retryAfterSec?: number;
  rateLimitUsage?: string | null;
  rateLimitLimit?: string | null;
  error?: string;
}

export async function runStravaBackfillPage(
  page: number,
  perPage = 100,
): Promise<StravaBackfillPageResult> {
  const res = await apiFetch('/api/strava/backfill', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ page, perPage }),
  });
  const data = (await res.json()) as Partial<StravaBackfillPageResult>;
  if (res.status === 429) {
    return {
      page,
      fetched: 0,
      imported: 0,
      skippedNoGps: 0,
      hasMore: true,
      rateLimited: true,
      retryAfterSec: data.retryAfterSec ?? 900,
      error: data.error || 'Strava rate limit reached.',
    };
  }
  if (!res.ok) {
    throw new Error(data.error || `Backfill failed (${res.status})`);
  }
  return {
    page: data.page ?? page,
    fetched: data.fetched ?? 0,
    imported: data.imported ?? 0,
    skippedNoGps: data.skippedNoGps ?? 0,
    hasMore: Boolean(data.hasMore),
    rateLimitUsage: data.rateLimitUsage ?? null,
    rateLimitLimit: data.rateLimitLimit ?? null,
  };
}
