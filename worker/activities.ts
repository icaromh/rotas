import { getAuthenticatedUser } from './auth';
import { recomputeUserCoverage } from './coverage';

export interface StoredActivityPayload {
  id: string;
  name: string;
  sport: string;
  startedAt?: string;
  coordinates: [number, number][];
}

const BATCH_SIZE = 50;

export async function handleActivitiesRequest(
  request: Request,
  db: D1Database,
  ctx?: ExecutionContext,
): Promise<Response> {
  const user = await getAuthenticatedUser(request, db);
  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (request.method === 'GET') {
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

    const activities: StoredActivityPayload[] = [];
    for (const row of results || []) {
      try {
        const coordinates = JSON.parse(row.coordinates_json) as [number, number][];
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

    return Response.json({ activities });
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
      `INSERT INTO activities (id, user_id, name, sport, started_at, coordinates_json)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, id) DO UPDATE SET
         name = excluded.name,
         sport = excluded.sport,
         started_at = excluded.started_at,
         coordinates_json = excluded.coordinates_json`,
    );

    for (let i = 0; i < valid.length; i += BATCH_SIZE) {
      const chunk = valid.slice(i, i + BATCH_SIZE);
      await db.batch(
        chunk.map((a) =>
          stmt.bind(
            a.id,
            user.id,
            a.name,
            a.sport,
            a.startedAt ?? null,
            JSON.stringify(a.coordinates),
          ),
        ),
      );
    }

    if (valid.length > 0 && ctx) {
      // Automatically recompute affected city coverage in the background after uploading new activities
      ctx.waitUntil(
        recomputeUserCoverage(db, user.id, valid).catch(() => {
          // Non-fatal background recompute
        }),
      );
    }

    return Response.json({ savedCount: valid.length });
  }

  if (request.method === 'DELETE') {
    await db.prepare('DELETE FROM activities WHERE user_id = ?').bind(user.id).run();
    return Response.json({ ok: true });
  }

  return Response.json({ error: 'Method not allowed.' }, { status: 405 });
}
