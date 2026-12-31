import type { LocalActivity } from '../utils/activityParser';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data?.error) return data.error;
  } catch {
    // ignore
  }
  return fallback;
}

export async function fetchCurrentUser(): Promise<AuthUser | null> {
  const res = await fetch('/api/auth/me', { credentials: 'include' });
  if (!res.ok) return null;
  const data = (await res.json()) as { user: AuthUser | null };
  return data.user ?? null;
}

export async function loginUser(email: string, password: string): Promise<AuthUser> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Login failed.'));
  }
  const data = (await res.json()) as { user: AuthUser };
  resetCloudActivitiesCache();
  return data.user;
}

export async function registerUser(
  email: string,
  password: string,
  name?: string,
): Promise<AuthUser> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, name }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Registration failed.'));
  }
  const data = (await res.json()) as { user: AuthUser };
  resetCloudActivitiesCache();
  return data.user;
}

export async function logoutUser(): Promise<void> {
  resetCloudActivitiesCache();
  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
  });
}

const DOWNLOAD_BATCH_SIZE = 40;
const DOWNLOAD_BATCH_CONCURRENCY = 3;
const DELTA_SYNC_OVERLAP_MS = 5_000;

let cachedCloudActivities: LocalActivity[] | null = null;
let cachedCloudServerTime: string | null = null;

export function resetCloudActivitiesCache(): void {
  cachedCloudActivities = null;
  cachedCloudServerTime = null;
}

async function fetchActivitiesInBatches(ids: string[]): Promise<LocalActivity[]> {
  if (ids.length === 0) return [];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += DOWNLOAD_BATCH_SIZE) {
    chunks.push(ids.slice(i, i + DOWNLOAD_BATCH_SIZE));
  }

  const batchResults: LocalActivity[][] = new Array(chunks.length);
  let nextIndex = 0;
  let aborted = false;

  async function runWorker(): Promise<void> {
    while (!aborted && nextIndex < chunks.length) {
      const idx = nextIndex++;
      const res = await fetch('/api/activities/batch', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: chunks[idx] }),
      });
      if (!res.ok) {
        aborted = true;
        throw new Error(await parseErrorMessage(res, 'Failed to load activities.'));
      }
      const data = (await res.json()) as { activities?: LocalActivity[] };
      batchResults[idx] = Array.isArray(data.activities) ? data.activities : [];
    }
  }

  const workerCount = Math.min(DOWNLOAD_BATCH_CONCURRENCY, chunks.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return batchResults.flat();
}

export async function fetchCloudActivities(options?: {
  forceFull?: boolean;
}): Promise<LocalActivity[]> {
  const canUseDelta =
    !options?.forceFull && cachedCloudActivities !== null && cachedCloudServerTime !== null;

  let manifestUrl = '/api/activities?ids_only=1';
  if (canUseDelta && cachedCloudServerTime) {
    const parsedMs = Date.parse(cachedCloudServerTime);
    if (Number.isFinite(parsedMs)) {
      const sinceIso = new Date(Math.max(0, parsedMs - DELTA_SYNC_OVERLAP_MS)).toISOString();
      manifestUrl = `/api/activities?ids_only=1&since=${encodeURIComponent(sinceIso)}`;
    }
  }

  const manifestRes = await fetch(manifestUrl, { credentials: 'include' });
  if (!manifestRes.ok) {
    throw new Error(await parseErrorMessage(manifestRes, 'Failed to load activities.'));
  }
  const manifest = (await manifestRes.json()) as { ids?: string[]; serverTime?: string };
  const ids = Array.isArray(manifest.ids) ? manifest.ids : [];
  const nextServerTime =
    typeof manifest.serverTime === 'string' ? manifest.serverTime : new Date().toISOString();

  if (canUseDelta && cachedCloudActivities !== null) {
    const existingIds = new Set(cachedCloudActivities.map((a) => a.id));
    const missingIds = ids.filter((id) => !existingIds.has(id));
    cachedCloudServerTime = nextServerTime;
    if (missingIds.length === 0) {
      return cachedCloudActivities;
    }
    const added = await fetchActivitiesInBatches(missingIds);
    cachedCloudActivities = [...added, ...cachedCloudActivities];
    return cachedCloudActivities;
  }

  if (ids.length === 0) {
    cachedCloudActivities = [];
    cachedCloudServerTime = nextServerTime;
    return [];
  }

  const allActivities = await fetchActivitiesInBatches(ids);
  cachedCloudActivities = allActivities;
  cachedCloudServerTime = nextServerTime;
  return allActivities;
}

const UPLOAD_CHUNK_SIZE = 50;

export async function uploadCloudActivities(activities: LocalActivity[]): Promise<number> {
  if (activities.length === 0) return 0;
  let totalSaved = 0;
  for (let i = 0; i < activities.length; i += UPLOAD_CHUNK_SIZE) {
    const chunk = activities.slice(i, i + UPLOAD_CHUNK_SIZE);
    const res = await fetch('/api/activities', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activities: chunk }),
    });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Failed to upload activities.'));
    }
    const data = (await res.json()) as { savedCount?: number };
    totalSaved += data.savedCount ?? chunk.length;
  }
  return totalSaved;
}

export async function clearCloudActivities(): Promise<void> {
  resetCloudActivitiesCache();
  const res = await fetch('/api/activities', {
    method: 'DELETE',
    credentials: 'include',
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Failed to clear cloud activities.'));
  }
}

export interface DivisionProgress {
  divisionId: string;
  divisionName: string;
  subtype: string;
  sport: string;
  country?: string;
  totalMeters: number;
  coveredMeters: number;
  updatedAt?: string;
}

export async function fetchCloudCoverage(): Promise<DivisionProgress[]> {
  const res = await fetch('/api/coverage', { credentials: 'include' });
  if (!res.ok) return [];
  const data = (await res.json()) as { progress?: DivisionProgress[] };
  return data.progress || [];
}

export async function saveCloudCoverage(items: DivisionProgress[]): Promise<void> {
  if (items.length === 0) return;
  await fetch('/api/coverage', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });
}
