import { getAuthenticatedUser } from './auth';

export interface DivisionProgressPayload {
  divisionId: string;
  divisionName: string;
  subtype: string;
  sport: string;
  totalMeters: number;
  coveredMeters: number;
  updatedAt?: string;
}

export async function handleCoverageRequest(
  request: Request,
  db: D1Database,
  pathname = '/api/coverage',
): Promise<Response> {
  const user = await getAuthenticatedUser(request, db);
  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Keep /api/coverage/recompute lightweight (returns persisted progress without blowing Worker CPU on 2,000+ routes)
  if (pathname === '/api/coverage/recompute' && request.method === 'POST') {
    const { results } = await db
      .prepare(
        `SELECT division_id, division_name, subtype, sport, total_meters, covered_meters, updated_at
         FROM user_division_progress
         WHERE user_id = ?
         ORDER BY (CASE WHEN total_meters > 0 THEN covered_meters / total_meters ELSE 0 END) DESC`,
      )
      .bind(user.id)
      .all<{
        division_id: string;
        division_name: string;
        subtype: string;
        sport: string;
        total_meters: number;
        covered_meters: number;
        updated_at: string;
      }>();

    const progress: DivisionProgressPayload[] = (results || []).map((r) => ({
      divisionId: r.division_id,
      divisionName: r.division_name,
      subtype: r.subtype,
      sport: r.sport,
      totalMeters: r.total_meters,
      coveredMeters: r.covered_meters,
      updatedAt: r.updated_at,
    }));

    return Response.json({ recomputedCount: progress.length, progress });
  }

  if (request.method === 'GET') {
    const { results } = await db
      .prepare(
        `SELECT division_id, division_name, subtype, sport, total_meters, covered_meters, updated_at
         FROM user_division_progress
         WHERE user_id = ?
         ORDER BY (CASE WHEN total_meters > 0 THEN covered_meters / total_meters ELSE 0 END) DESC`,
      )
      .bind(user.id)
      .all<{
        division_id: string;
        division_name: string;
        subtype: string;
        sport: string;
        total_meters: number;
        covered_meters: number;
        updated_at: string;
      }>();

    const progress: DivisionProgressPayload[] = (results || []).map((r) => ({
      divisionId: r.division_id,
      divisionName: r.division_name,
      subtype: r.subtype,
      sport: r.sport,
      totalMeters: r.total_meters,
      coveredMeters: r.covered_meters,
      updatedAt: r.updated_at,
    }));

    return Response.json({ progress });
  }

  if (request.method === 'POST') {
    let body: { items?: unknown };
    try {
      body = (await request.json()) as { items?: unknown };
    } catch {
      return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
    }

    if (!Array.isArray(body.items)) {
      return Response.json({ error: 'Expected items array.' }, { status: 400 });
    }

    const valid: DivisionProgressPayload[] = [];
    for (const raw of body.items) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Partial<DivisionProgressPayload>;
      if (typeof item.divisionId !== 'string' || !item.divisionId) continue;
      if (typeof item.divisionName !== 'string' || !item.divisionName) continue;
      if (typeof item.totalMeters !== 'number' || typeof item.coveredMeters !== 'number') continue;

      valid.push({
        divisionId: item.divisionId.slice(0, 150),
        divisionName: item.divisionName.slice(0, 150),
        subtype: (typeof item.subtype === 'string' && item.subtype
          ? item.subtype
          : 'neighborhood'
        ).slice(0, 50),
        sport: (typeof item.sport === 'string' && item.sport ? item.sport : 'all').slice(0, 20),
        totalMeters: Math.max(0, item.totalMeters),
        coveredMeters: Math.max(0, Math.min(item.totalMeters, item.coveredMeters)),
      });
    }

    if (valid.length > 0) {
      const stmt = db.prepare(
        `INSERT INTO user_division_progress (user_id, division_id, division_name, subtype, sport, total_meters, covered_meters, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(user_id, division_id, sport) DO UPDATE SET
           division_name = excluded.division_name,
           subtype = excluded.subtype,
           total_meters = excluded.total_meters,
           covered_meters = excluded.covered_meters,
           updated_at = datetime('now')
         WHERE user_division_progress.division_name != excluded.division_name
            OR user_division_progress.subtype != excluded.subtype
            OR user_division_progress.total_meters != excluded.total_meters
            OR user_division_progress.covered_meters != excluded.covered_meters`,
      );
      await db.batch(
        valid.map((v) =>
          stmt.bind(
            user.id,
            v.divisionId,
            v.divisionName,
            v.subtype,
            v.sport,
            v.totalMeters,
            v.coveredMeters,
          ),
        ),
      );
    }

    return Response.json({ savedCount: valid.length });
  }

  if (request.method === 'DELETE') {
    await db.prepare('DELETE FROM user_division_progress WHERE user_id = ?').bind(user.id).run();
    return Response.json({ ok: true });
  }

  return Response.json({ error: 'Method not allowed.' }, { status: 405 });
}
