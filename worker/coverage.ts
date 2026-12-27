import { getAuthenticatedUser } from './auth';
import { fetchCitiesFromOverture, fetchRoadGraphFromOverture } from './overture';
import { buildActivitySegmentGrid } from '../packages/core/src/coverageMatcher';
import {
  computeGeometryBbox,
  createDivisionCoverageAccumulator,
  pointInGeometry,
  splitBboxIntoRoadChunks,
} from '../packages/core/src/divisionCoverage';

export interface DivisionProgressPayload {
  divisionId: string;
  divisionName: string;
  subtype: string;
  sport: string;
  totalMeters: number;
  coveredMeters: number;
  updatedAt?: string;
}

interface RawActivityCoords {
  coordinates: [number, number][];
}

interface ActivityRegionCluster {
  bbox: [number, number, number, number]; // [minLat, minLng, maxLat, maxLng]
  activities: RawActivityCoords[];
}

/**
 * Buckets activities into tight ~25 km geographic clusters so multi-city histories
 * (e.g. Barcelona + Lisbon + Vienna) never form one giant Europe-wide bbox that exceeds
 * Overture PMTiles tile limits.
 */
export function clusterActivityRegions(activities: RawActivityCoords[]): ActivityRegionCluster[] {
  const CELL_DEG = 0.25;
  const buckets = new Map<
    string,
    {
      minLat: number;
      maxLat: number;
      minLng: number;
      maxLng: number;
      activities: RawActivityCoords[];
    }
  >();

  for (const act of activities) {
    if (!act.coordinates || act.coordinates.length < 2) continue;
    let aMinLat = 90;
    let aMaxLat = -90;
    let aMinLng = 180;
    let aMaxLng = -180;
    for (const [lng, lat] of act.coordinates) {
      if (lat < aMinLat) aMinLat = lat;
      if (lat > aMaxLat) aMaxLat = lat;
      if (lng < aMinLng) aMinLng = lng;
      if (lng > aMaxLng) aMaxLng = lng;
    }
    if (aMinLat > aMaxLat) continue;
    const cLat = (aMinLat + aMaxLat) * 0.5;
    const cLng = (aMinLng + aMaxLng) * 0.5;
    const key = `${Math.floor(cLat / CELL_DEG)}:${Math.floor(cLng / CELL_DEG)}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.minLat = Math.min(existing.minLat, aMinLat);
      existing.maxLat = Math.max(existing.maxLat, aMaxLat);
      existing.minLng = Math.min(existing.minLng, aMinLng);
      existing.maxLng = Math.max(existing.maxLng, aMaxLng);
      existing.activities.push(act);
    } else {
      buckets.set(key, {
        minLat: aMinLat,
        maxLat: aMaxLat,
        minLng: aMinLng,
        maxLng: aMaxLng,
        activities: [act],
      });
    }
  }

  return Array.from(buckets.values())
    .sort((a, b) => b.activities.length - a.activities.length)
    .map((b) => {
      // Clamp each cluster bbox to at most 0.45° span around its center so Overture tile count stays small
      const cLat = (b.minLat + b.maxLat) * 0.5;
      const cLng = (b.minLng + b.maxLng) * 0.5;
      const halfLat = Math.min(0.22, (b.maxLat - b.minLat) * 0.5 + 0.015);
      const halfLng = Math.min(0.22, (b.maxLng - b.minLng) * 0.5 + 0.015);
      return {
        bbox: [cLat - halfLat, cLng - halfLng, cLat + halfLat, cLng + halfLng],
        activities: b.activities,
      };
    });
}

function bboxesOverlap(
  a: [number, number, number, number],
  b: [number, number, number, number],
): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

/**
 * Recomputes city-level coverage on the server using Overture Maps PMTiles and persists
 * results to `user_division_progress` in D1. Safe to call inside `ctx.waitUntil(...)`.
 */
export async function recomputeUserCoverage(
  db: D1Database,
  userId: string,
  targetSubset?: RawActivityCoords[],
): Promise<DivisionProgressPayload[]> {
  // Always load all user activities so city totals reflect full history in each affected cluster
  const { results } = await db
    .prepare(`SELECT coordinates_json FROM activities WHERE user_id = ?`)
    .bind(userId)
    .all<{ coordinates_json: string }>();

  const allActivities: RawActivityCoords[] = [];
  for (const row of results || []) {
    try {
      const coords = JSON.parse(row.coordinates_json) as [number, number][];
      if (Array.isArray(coords) && coords.length >= 2) {
        allActivities.push({ coordinates: coords });
      }
    } catch {
      // ignore malformed row
    }
  }
  if (allActivities.length === 0) return [];

  const allClusters = clusterActivityRegions(allActivities);
  let clustersToProcess = allClusters;

  // If triggered by a specific upload, only recompute clusters overlapping the uploaded activities
  if (targetSubset && targetSubset.length > 0) {
    const uploadClusters = clusterActivityRegions(targetSubset);
    clustersToProcess = allClusters.filter((c) =>
      uploadClusters.some((u) => bboxesOverlap(c.bbox, u.bbox)),
    );
  }

  const computedByCity = new Map<string, DivisionProgressPayload>();

  for (const cluster of clustersToProcess.slice(0, 12)) {
    let citiesRes: { features: any[] };
    try {
      citiesRes = await fetchCitiesFromOverture(cluster.bbox);
    } catch {
      continue;
    }

    const cityFeatures = (citiesRes.features || []).filter((f: any) => {
      const geom = f?.geometry;
      return (
        geom &&
        (geom.type === 'Polygon' || geom.type === 'MultiPolygon') &&
        Boolean(f.properties?.name)
      );
    });

    if (cityFeatures.length === 0) continue;

    // Sample points from this cluster's activities to cheaply verify which cities were actually visited
    const samplePts: [number, number][] = [];
    for (const act of cluster.activities) {
      const step = Math.max(1, Math.floor(act.coordinates.length / 25));
      for (let i = 0; i < act.coordinates.length; i += step) {
        samplePts.push(act.coordinates[i]);
      }
    }

    // Build spatial segment grid once per cluster
    const grid = buildActivitySegmentGrid(cluster.activities.map((a) => a.coordinates));

    for (const feat of cityFeatures) {
      const gb = computeGeometryBbox(feat.geometry);
      if (!gb) continue;
      if (!bboxesOverlap(gb, cluster.bbox)) continue;

      // Skip neighboring municipalities that have zero GPS points inside their boundary
      const touched = samplePts.some(([lng, lat]) => pointInGeometry(lat, lng, feat.geometry));
      if (!touched) continue;

      const cityName = String(feat.properties.name);
      const cityId = String(feat.properties.id || cityName);
      if (computedByCity.has(cityId)) continue;

      try {
        // Split large cities (Lisboa, Porto Alegre, Vienna, Barcelona) into <=16-tile chunks
        const chunks = splitBboxIntoRoadChunks(gb, feat.geometry, 4);
        const acc = createDivisionCoverageAccumulator(feat.geometry, grid);
        let loadedAny = false;
        for (const chunkBbox of chunks.slice(0, 16)) {
          try {
            const roadsData = await fetchRoadGraphFromOverture({
              bbox: chunkBbox,
              mode: 'walk',
              safety: 'any',
            });
            if (roadsData.elements && roadsData.elements.length > 0) {
              acc.addRoadData(roadsData as any);
              loadedAny = true;
            }
          } catch {
            // Continue with remaining chunks if one chunk fails
          }
        }
        if (!loadedAny) continue;
        const cov = acc.getResult();
        if (cov.totalMeters > 0 && cov.coveredMeters > 50) {
          computedByCity.set(cityId, {
            divisionId: cityId.slice(0, 150),
            divisionName: cityName.slice(0, 150),
            subtype: 'city',
            sport: 'all',
            totalMeters: cov.totalMeters,
            coveredMeters: Math.min(cov.totalMeters, cov.coveredMeters),
          });
        }
      } catch {
        // Skip transient tile read failure
      }
    }
  }

  const saved = Array.from(computedByCity.values());
  if (saved.length > 0) {
    const stmt = db.prepare(
      `INSERT INTO user_division_progress (user_id, division_id, division_name, subtype, sport, total_meters, covered_meters, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(user_id, division_id, sport) DO UPDATE SET
         division_name = excluded.division_name,
         subtype = excluded.subtype,
         total_meters = excluded.total_meters,
         covered_meters = excluded.covered_meters,
         updated_at = datetime('now')`,
    );
    await db.batch(
      saved.map((v) =>
        stmt.bind(
          userId,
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

  return saved;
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

  if (pathname === '/api/coverage/recompute' && request.method === 'POST') {
    const recomputed = await recomputeUserCoverage(db, user.id);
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

    return Response.json({ recomputedCount: recomputed.length, progress });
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
           updated_at = datetime('now')`,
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
