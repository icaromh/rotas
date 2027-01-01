import { getAuthenticatedUser } from './auth';
import { decodeStoredCoordinates, encodeStoredCoordinates } from './polyline';

export interface StoredActivityPayload {
  id: string;
  name: string;
  sport: string;
  startedAt?: string;
  coordinates: [number, number][];
}

function computeCoordsBbox(coords: [number, number][]): {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
} | null {
  let minLat = 90;
  let maxLat = -90;
  let minLng = 180;
  let maxLng = -180;
  let found = false;
  for (const pt of coords) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lng = pt[0];
    const lat = pt[1];
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    found = true;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  return found ? { minLat, maxLat, minLng, maxLng } : null;
}

const BATCH_SIZE = 50;
const FETCH_BATCH_LIMIT = 50;

function parseActivityRows(
  results: Array<{
    id: string;
    name: string;
    sport: string;
    started_at: string | null;
    coordinates_json: string;
  }>,
): StoredActivityPayload[] {
  const activities: StoredActivityPayload[] = [];
  for (const row of results || []) {
    try {
      const coordinates = decodeStoredCoordinates(row.coordinates_json);
      if (!Array.isArray(coordinates) || coordinates.length < 2) continue;
      activities.push({
        id: row.id,
        name: row.name,
        sport: row.sport,
        startedAt: row.started_at || undefined,
        coordinates,
      });
    } catch {
      // Skip corrupted JSON row
    }
  }
  return activities;
}

export async function handleActivitiesRequest(
  request: Request,
  db: D1Database,
  _ctx?: ExecutionContext,
  pathname = '/api/activities',
): Promise<Response> {
  const user = await getAuthenticatedUser(request, db);
  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Selective batched download: POST /api/activities/batch { ids: string[] }
  if (pathname === '/api/activities/batch' && request.method === 'POST') {
    let body: { ids?: unknown };
    try {
      body = (await request.json()) as { ids?: unknown };
    } catch {
      return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
    }
    if (!Array.isArray(body.ids)) {
      return Response.json({ error: 'Expected an ids array.' }, { status: 400 });
    }
    const cleanIds = body.ids
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
      .slice(0, FETCH_BATCH_LIMIT);
    if (cleanIds.length === 0) {
      return Response.json({ activities: [] });
    }
    const placeholders = cleanIds.map(() => '?').join(',');
    // Intentionally omit SQL ORDER BY so SQLite uses PRIMARY KEY (user_id, id) point lookups
    // instead of scanning the entire user's idx_activities_user_started index on every batch.
    // We sort the <=50 returned rows in JS below.
    const { results } = await db
      .prepare(
        `SELECT id, name, sport, started_at, created_at, coordinates_json
         FROM activities
         WHERE user_id = ? AND id IN (${placeholders})`,
      )
      .bind(user.id, ...cleanIds)
      .all<{
        id: string;
        name: string;
        sport: string;
        started_at: string | null;
        created_at: string | null;
        coordinates_json: string;
      }>();

    const sortedRows = [...(results || [])].sort((a, b) => {
      const sa = a.started_at ?? '';
      const sb = b.started_at ?? '';
      if (sa !== sb) return sb.localeCompare(sa);
      const ca = a.created_at ?? '';
      const cb = b.created_at ?? '';
      return cb.localeCompare(ca);
    });

    return Response.json({ activities: parseActivityRows(sortedRows) });
  }

  if (request.method === 'GET') {
    const url = new URL(request.url);

    // Lightweight manifest: GET /api/activities?ids_only=1 (zero coordinates_json, index-only scan)
    // Optional incremental delta: &since=<ISO timestamp> reads only newly created rows
    if (url.searchParams.get('ids_only') === '1' || url.searchParams.get('ids_only') === 'true') {
      const sinceParam = url.searchParams.get('since')?.trim();
      const serverTime = new Date().toISOString();
      if (sinceParam) {
        const parsedSince = Date.parse(sinceParam);
        if (Number.isFinite(parsedSince)) {
          // SQLite datetime('now') stores 'YYYY-MM-DD HH:MM:SS' in UTC
          const sqliteSince = new Date(parsedSince).toISOString().slice(0, 19).replace('T', ' ');
          const { results } = await db
            .prepare(
              `SELECT id FROM activities
               WHERE user_id = ? AND created_at >= ?
               ORDER BY created_at DESC, id DESC`,
            )
            .bind(user.id, sqliteSince)
            .all<{ id: string }>();
          return Response.json({
            ids: (results || []).map((r) => r.id),
            since: sinceParam,
            serverTime,
          });
        }
      }
      const { results } = await db
        .prepare(
          `SELECT id FROM activities WHERE user_id = ? ORDER BY started_at DESC, created_at DESC`,
        )
        .bind(user.id)
        .all<{ id: string }>();
      return Response.json({ ids: (results || []).map((r) => r.id), serverTime });
    }

    // Optional pagination: GET /api/activities?limit=50&offset=0
    const limitParam = url.searchParams.get('limit');
    const offsetParam = url.searchParams.get('offset');
    if (limitParam !== null) {
      const limit = Math.max(1, Math.min(FETCH_BATCH_LIMIT, Number(limitParam) || 50));
      const offset = Math.max(0, Number(offsetParam) || 0);
      const { results } = await db
        .prepare(
          `SELECT id, name, sport, started_at, coordinates_json
           FROM activities
           WHERE user_id = ?
           ORDER BY started_at DESC, created_at DESC
           LIMIT ? OFFSET ?`,
        )
        .bind(user.id, limit + 1, offset)
        .all<{
          id: string;
          name: string;
          sport: string;
          started_at: string | null;
          coordinates_json: string;
        }>();
      const rows = results || [];
      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      return Response.json({ activities: parseActivityRows(pageRows), hasMore });
    }

    const { results } = await db
      .prepare(
        `SELECT id, name, sport, started_at, coordinates_json
         FROM activities
         WHERE user_id = ?
         ORDER BY started_at DESC, created_at DESC`,
      )
      .bind(user.id)
      .all<{
        id: string;
        name: string;
        sport: string;
        started_at: string | null;
        coordinates_json: string;
      }>();

    return Response.json({ activities: parseActivityRows(results || []) });
  }

  if (request.method === 'POST') {
    let body: { activities?: unknown };
    try {
      body = (await request.json()) as { activities?: unknown };
    } catch {
      return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
    }

    if (!Array.isArray(body.activities)) {
      return Response.json({ error: 'Expected an activities array.' }, { status: 400 });
    }

    const valid: StoredActivityPayload[] = [];
    for (const item of body.activities) {
      if (!item || typeof item !== 'object') continue;
      const a = item as Partial<StoredActivityPayload>;
      if (typeof a.id !== 'string' || !a.id) continue;
      if (!Array.isArray(a.coordinates) || a.coordinates.length < 2) continue;
      valid.push({
        id: a.id.slice(0, 200),
        name: (typeof a.name === 'string' && a.name.trim() ? a.name.trim() : a.id).slice(0, 200),
        sport: typeof a.sport === 'string' && a.sport ? a.sport.slice(0, 50) : 'unknown',
        startedAt: typeof a.startedAt === 'string' ? a.startedAt : undefined,
        coordinates: a.coordinates,
      });
    }

    const stmt = db.prepare(
      `INSERT INTO activities (id, user_id, name, sport, started_at, coordinates_json, min_lat, max_lat, min_lng, max_lng)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, id) DO UPDATE SET
         name = excluded.name,
         sport = excluded.sport,
         started_at = excluded.started_at,
         coordinates_json = excluded.coordinates_json,
         min_lat = excluded.min_lat,
         max_lat = excluded.max_lat,
         min_lng = excluded.min_lng,
         max_lng = excluded.max_lng
       WHERE activities.name != excluded.name
          OR activities.sport != excluded.sport
          OR COALESCE(activities.started_at, '') != COALESCE(excluded.started_at, '')
          OR activities.coordinates_json != excluded.coordinates_json`,
    );

    for (let i = 0; i < valid.length; i += BATCH_SIZE) {
      const chunk = valid.slice(i, i + BATCH_SIZE);
      await db.batch(
        chunk.map((a) => {
          const bb = computeCoordsBbox(a.coordinates);
          return stmt.bind(
            a.id,
            user.id,
            a.name,
            a.sport,
            a.startedAt ?? null,
            encodeStoredCoordinates(a.coordinates),
            bb?.minLat ?? null,
            bb?.maxLat ?? null,
            bb?.minLng ?? null,
            bb?.maxLng ?? null,
          );
        }),
      );
    }

    return Response.json({ savedCount: valid.length });
  }

  if (request.method === 'DELETE') {
    const url = new URL(request.url);
    const singleId = url.searchParams.get('id');
    if (singleId && singleId.trim().length > 0) {
      await db
        .prepare('DELETE FROM activities WHERE user_id = ? AND id = ?')
        .bind(user.id, singleId.trim())
        .run();
      return Response.json({ ok: true, deletedId: singleId.trim() });
    }
    await db.prepare('DELETE FROM activities WHERE user_id = ?').bind(user.id).run();
    return Response.json({ ok: true });
  }

  return Response.json({ error: 'Method not allowed.' }, { status: 405 });
}
