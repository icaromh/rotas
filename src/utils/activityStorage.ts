import type { LocalActivity } from './activityParser';
import { uploadCloudActivities } from '../api/auth';

const DB_NAME = 'rotas-activities-db';
const DB_VERSION = 3;
const STORE_NAME = 'activities';
const SESSION_STORE_NAME = 'active_session';
const CITY_ANALYTICS_STORE = 'city_analytics';

export interface ActiveLiveSessionRecord {
  id: 'current';
  startedAt: string;
  sport: 'bike' | 'walk';
  routeName: string | null;
  points: { lat: number; lng: number; ts: number }[];
  updatedAt: string;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(SESSION_STORE_NAME)) {
        db.createObjectStore(SESSION_STORE_NAME, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(CITY_ANALYTICS_STORE)) {
        db.createObjectStore(CITY_ANALYTICS_STORE, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function loadStoredActivities(): Promise<LocalActivity[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as LocalActivity[]) || []);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

export async function saveStoredActivities(activities: LocalActivity[]): Promise<void> {
  if (activities.length === 0) return;
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    for (const activity of activities) {
      store.put(activity);
    }
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function deleteStoredActivity(id: string): Promise<void> {
  if (!id) return;
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function savePendingActivity(activity: LocalActivity): Promise<LocalActivity> {
  const pendingRecord: LocalActivity = {
    ...activity,
    syncStatus: 'pending',
  };
  await saveStoredActivities([pendingRecord]);
  return pendingRecord;
}

export async function loadPendingActivities(): Promise<LocalActivity[]> {
  const all = await loadStoredActivities();
  return all.filter((a) => a.syncStatus === 'pending');
}

export async function markActivitiesSynced(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const idSet = new Set(ids);
  const all = await loadStoredActivities();
  const updated = all
    .filter((a) => idSet.has(a.id))
    .map((a) => ({ ...a, syncStatus: 'synced' as const }));
  await saveStoredActivities(updated);
}

/**
 * Merges cloud activities with unsynced local pending activities (deduplicated by id)
 * so offline recordings are always visible even before cloud sync finishes.
 */
export function mergeCloudAndPendingActivities(
  cloud: LocalActivity[],
  pending: LocalActivity[],
): LocalActivity[] {
  if (pending.length === 0) return cloud;
  const seen = new Set(cloud.map((a) => a.id));
  const extra = pending.filter((a) => !seen.has(a.id));
  return [...extra, ...cloud];
}

/**
 * Uploads all locally queued `pending` activities to the server when online,
 * marking them `synced` on success. Safe to call repeatedly (idempotent on D1).
 */
export async function syncPendingActivitiesToCloud(): Promise<{
  syncedCount: number;
  remainingCount: number;
}> {
  const pending = await loadPendingActivities();
  if (pending.length === 0) {
    return { syncedCount: 0, remainingCount: 0 };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { syncedCount: 0, remainingCount: pending.length };
  }

  try {
    await uploadCloudActivities(pending);
    await markActivitiesSynced(pending.map((a) => a.id));
    return { syncedCount: pending.length, remainingCount: 0 };
  } catch (err) {
    console.warn('[offline-sync] Failed to sync pending activities:', err);
    return { syncedCount: 0, remainingCount: pending.length };
  }
}

export async function clearStoredActivities(): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function saveActiveLiveSession(
  session: Omit<ActiveLiveSessionRecord, 'id' | 'updatedAt'>,
): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SESSION_STORE_NAME, 'readwrite');
    const store = tx.objectStore(SESSION_STORE_NAME);
    const record: ActiveLiveSessionRecord = {
      ...session,
      id: 'current',
      updatedAt: new Date().toISOString(),
    };
    store.put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function loadActiveLiveSession(): Promise<ActiveLiveSessionRecord | null> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SESSION_STORE_NAME, 'readonly');
    const store = tx.objectStore(SESSION_STORE_NAME);
    const req = store.get('current');
    req.onsuccess = () => resolve((req.result as ActiveLiveSessionRecord) || null);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

export async function clearActiveLiveSession(): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SESSION_STORE_NAME, 'readwrite');
    const store = tx.objectStore(SESSION_STORE_NAME);
    store.delete('current');
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function saveCachedCityAnalytics<T extends { divisionId: string; sport: string }>(
  cities: T[],
): Promise<void> {
  if (cities.length === 0) return;
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CITY_ANALYTICS_STORE, 'readwrite');
    const store = tx.objectStore(CITY_ANALYTICS_STORE);
    for (const city of cities) {
      store.put({ ...city, key: `${city.divisionId}:${city.sport}` });
    }
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function loadCachedCityAnalytics<T = any>(): Promise<T[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CITY_ANALYTICS_STORE, 'readonly');
    const store = tx.objectStore(CITY_ANALYTICS_STORE);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

export async function clearCachedCityAnalytics(): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CITY_ANALYTICS_STORE, 'readwrite');
    const store = tx.objectStore(CITY_ANALYTICS_STORE);
    store.clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}
