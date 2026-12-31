import * as SQLite from 'expo-sqlite';
import type { LocalActivity } from '@rotas/core';

export interface ActiveSessionRow {
  startedAt: string;
  sport: 'bike' | 'walk' | 'run';
  routeName: string | null;
  points: { lat: number; lng: number; ts: number }[];
  updatedAt: string;
}

export interface CachedCityAnalyticsRow {
  divisionId: string;
  divisionName: string;
  subtype: string;
  sport: string;
  country?: string;
  totalMeters: number;
  coveredMeters: number;
  geometry?: any;
  bbox?: [number, number, number, number];
  coveredSegments?: [[number, number], [number, number]][];
  uncoveredSegments?: [[number, number], [number, number]][];
}

export interface SavedPlannedRouteRow {
  id: string;
  name: string;
  sport: 'walk' | 'run' | 'bike';
  distanceKm: number;
  estimatedMinutes: number;
  path: { lat: number; lng: number }[];
  createdAt: string;
}

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync('rotas.db');
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS activities (
          id TEXT PRIMARY KEY NOT NULL,
          name TEXT NOT NULL,
          sport TEXT NOT NULL DEFAULT 'walk',
          started_at TEXT NOT NULL,
          coordinates_json TEXT NOT NULL,
          sync_status TEXT NOT NULL DEFAULT 'synced'
        );
        CREATE TABLE IF NOT EXISTS active_session (
          id TEXT PRIMARY KEY NOT NULL,
          started_at TEXT NOT NULL,
          sport TEXT NOT NULL,
          route_name TEXT,
          points_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS city_analytics (
          key TEXT PRIMARY KEY NOT NULL,
          division_id TEXT NOT NULL,
          division_name TEXT NOT NULL,
          subtype TEXT NOT NULL DEFAULT 'city',
          sport TEXT NOT NULL DEFAULT 'all',
          total_meters REAL NOT NULL,
          covered_meters REAL NOT NULL,
          payload_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS kv_prefs (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS saved_routes (
          id TEXT PRIMARY KEY NOT NULL,
          name TEXT NOT NULL,
          sport TEXT NOT NULL DEFAULT 'walk',
          distance_km REAL NOT NULL DEFAULT 0,
          estimated_min INTEGER NOT NULL DEFAULT 0,
          path_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS cat_encounters (
          id TEXT PRIMARY KEY NOT NULL,
          cat_id TEXT NOT NULL,
          date_key TEXT NOT NULL,
          lat REAL NOT NULL,
          lng REAL NOT NULL,
          discovered_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS completed_blocks (
          division_id TEXT PRIMARY KEY NOT NULL,
          blocks_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
      return db;
    })();
  }
  return dbPromise;
}

export async function loadLocalActivities(): Promise<LocalActivity[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    id: string;
    name: string;
    sport: string;
    started_at: string;
    coordinates_json: string;
    sync_status: 'synced' | 'pending';
  }>(
    'SELECT id, name, sport, started_at, coordinates_json, sync_status FROM activities ORDER BY started_at DESC',
  );

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    sport: r.sport,
    importedAt: r.started_at,
    coordinates: JSON.parse(r.coordinates_json) as [number, number][],
    syncStatus: r.sync_status,
  }));
}

export async function saveLocalActivities(
  activities: LocalActivity[],
  syncStatus: 'synced' | 'pending' = 'synced',
): Promise<void> {
  if (activities.length === 0) return;
  const db = await getDb();
  await db.withTransactionAsync(async () => {
    for (const a of activities) {
      await db.runAsync(
        `INSERT INTO activities (id, name, sport, started_at, coordinates_json, sync_status)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           sport = excluded.sport,
           started_at = excluded.started_at,
           coordinates_json = excluded.coordinates_json,
           sync_status = excluded.sync_status`,
        a.id,
        a.name,
        a.sport || 'walk',
        a.importedAt,
        JSON.stringify(a.coordinates),
        a.syncStatus || syncStatus,
      );
    }
  });
}

export async function loadPendingActivities(): Promise<LocalActivity[]> {
  const all = await loadLocalActivities();
  return all.filter((a) => a.syncStatus === 'pending');
}

export async function markActivitiesSynced(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();
  const placeholders = ids.map(() => '?').join(',');
  await db.runAsync(
    `UPDATE activities SET sync_status = 'synced' WHERE id IN (${placeholders})`,
    ...ids,
  );
}

export async function deleteLocalActivity(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM activities WHERE id = ?', id);
}

export async function clearLocalActivities(): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM activities');
}

export async function saveActiveSession(
  session: Omit<ActiveSessionRow, 'updatedAt'>,
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO active_session (id, started_at, sport, route_name, points_json, updated_at)
     VALUES ('current', ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       started_at = excluded.started_at,
       sport = excluded.sport,
       route_name = excluded.route_name,
       points_json = excluded.points_json,
       updated_at = excluded.updated_at`,
    session.startedAt,
    session.sport,
    session.routeName,
    JSON.stringify(session.points),
    new Date().toISOString(),
  );
}

export async function loadActiveSession(): Promise<ActiveSessionRow | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{
    started_at: string;
    sport: 'bike' | 'walk' | 'run';
    route_name: string | null;
    points_json: string;
    updated_at: string;
  }>(
    `SELECT started_at, sport, route_name, points_json, updated_at FROM active_session WHERE id = 'current'`,
  );

  if (!row) return null;
  return {
    startedAt: row.started_at,
    sport: row.sport,
    routeName: row.route_name,
    points: JSON.parse(row.points_json),
    updatedAt: row.updated_at,
  };
}

export async function clearActiveSession(): Promise<void> {
  const db = await getDb();
  await db.runAsync(`DELETE FROM active_session WHERE id = 'current'`);
}

export async function saveCachedCities(cities: CachedCityAnalyticsRow[]): Promise<void> {
  if (cities.length === 0) return;
  const db = await getDb();
  await db.withTransactionAsync(async () => {
    for (const c of cities) {
      const key = `${c.divisionId}:${c.sport}`;
      await db.runAsync(
        `INSERT INTO city_analytics (key, division_id, division_name, subtype, sport, total_meters, covered_meters, payload_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           division_name = excluded.division_name,
           total_meters = excluded.total_meters,
           covered_meters = excluded.covered_meters,
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at`,
        key,
        c.divisionId,
        c.divisionName,
        c.subtype || 'city',
        c.sport,
        c.totalMeters,
        c.coveredMeters,
        // Only persist lightweight geometry, bbox & country (~5 KB/city); never persist tens of thousands of street segments (prevents iOS OOM)
        JSON.stringify({
          geometry: c.geometry,
          bbox: c.bbox,
          country: c.country,
        }),
        new Date().toISOString(),
      );
    }
  });
}

export async function loadCachedCities(): Promise<CachedCityAnalyticsRow[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    division_id: string;
    division_name: string;
    subtype: string;
    sport: string;
    total_meters: number;
    covered_meters: number;
    payload_json: string;
  }>(
    'SELECT division_id, division_name, subtype, sport, total_meters, covered_meters, payload_json FROM city_analytics',
  );

  return rows.map((r) => {
    const extra = JSON.parse(r.payload_json || '{}');
    return {
      divisionId: r.division_id,
      divisionName: r.division_name,
      subtype: r.subtype,
      sport: r.sport,
      totalMeters: r.total_meters,
      coveredMeters: r.covered_meters,
      geometry: extra.geometry,
      bbox: extra.bbox,
      country: typeof extra.country === 'string' ? extra.country : undefined,
      coveredSegments: extra.coveredSegments,
      uncoveredSegments: extra.uncoveredSegments,
    };
  });
}

export async function clearCachedCities(): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM city_analytics');
}

export async function loadAllPrefs(): Promise<Record<string, string>> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ key: string; value: string }>(
    'SELECT key, value FROM kv_prefs',
  );
  const out: Record<string, string> = {};
  for (const r of rows) {
    out[r.key] = r.value;
  }
  return out;
}

export async function savePref(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO kv_prefs (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    key,
    value,
  );
}

export async function savePlannedRoute(route: SavedPlannedRouteRow): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO saved_routes
      (id, name, sport, distance_km, estimated_min, path_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    route.id,
    route.name,
    route.sport,
    route.distanceKm,
    route.estimatedMinutes,
    JSON.stringify(route.path),
    route.createdAt,
  );
}

export async function loadSavedPlannedRoutes(): Promise<SavedPlannedRouteRow[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    id: string;
    name: string;
    sport: string;
    distance_km: number;
    estimated_min: number;
    path_json: string;
    created_at: string;
  }>(
    `SELECT id, name, sport, distance_km, estimated_min, path_json, created_at
     FROM saved_routes ORDER BY created_at DESC`,
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    sport: r.sport === 'bike' ? 'bike' : r.sport === 'run' ? 'run' : 'walk',
    distanceKm: r.distance_km,
    estimatedMinutes: r.estimated_min,
    path: JSON.parse(r.path_json),
    createdAt: r.created_at,
  }));
}

export async function deleteSavedPlannedRoute(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(`DELETE FROM saved_routes WHERE id = ?`, id);
}

export interface StoredCatEncounterRow {
  id: string;
  catId: 'cappuccino' | 'limoncello';
  dateKey: string;
  lat: number;
  lng: number;
  discoveredAt: string;
}

export async function loadCatEncounters(): Promise<StoredCatEncounterRow[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    id: string;
    cat_id: string;
    date_key: string;
    lat: number;
    lng: number;
    discovered_at: string;
  }>(
    'SELECT id, cat_id, date_key, lat, lng, discovered_at FROM cat_encounters ORDER BY discovered_at DESC',
  );
  return rows.map((r) => ({
    id: r.id,
    catId: r.cat_id === 'limoncello' ? 'limoncello' : 'cappuccino',
    dateKey: r.date_key,
    lat: r.lat,
    lng: r.lng,
    discoveredAt: r.discovered_at,
  }));
}

export async function saveCatEncounter(encounter: StoredCatEncounterRow): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR IGNORE INTO cat_encounters (id, cat_id, date_key, lat, lng, discovered_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    encounter.id,
    encounter.catId,
    encounter.dateKey,
    encounter.lat,
    encounter.lng,
    encounter.discoveredAt,
  );
}

/**
 * Persists compact road-verified completed block rings (`[lng, lat][]`, typically 4–12 vertices each)
 * for a city. Never stores raw road segments (`coveredSegments`/`uncoveredSegments`).
 */
export async function saveCompletedBlocksForCity(
  divisionId: string,
  rings: [number, number][][],
): Promise<void> {
  if (!divisionId) return;
  const db = await getDb();
  const capped = rings.slice(0, 2_500);
  await db.runAsync(
    `INSERT INTO completed_blocks (division_id, blocks_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(division_id) DO UPDATE SET
       blocks_json = excluded.blocks_json,
       updated_at = excluded.updated_at`,
    divisionId,
    JSON.stringify(capped),
    new Date().toISOString(),
  );
}

export async function loadAllCompletedBlocks(maxBlocks = 5_000): Promise<[number, number][][]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ blocks_json: string }>(
    'SELECT blocks_json FROM completed_blocks ORDER BY updated_at DESC',
  );
  const out: [number, number][][] = [];
  for (const row of rows) {
    if (out.length >= maxBlocks) break;
    try {
      const parsed = JSON.parse(row.blocks_json) as [number, number][][];
      if (!Array.isArray(parsed)) continue;
      for (const ring of parsed) {
        if (out.length >= maxBlocks) break;
        if (Array.isArray(ring) && ring.length >= 4) {
          out.push(ring);
        }
      }
    } catch {
      // ignore malformed row
    }
  }
  return out;
}
