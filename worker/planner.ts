import { getAuthenticatedUser } from './auth';
import { handleOverpassRequest, isAllowedOrigin } from './overpass';
import { handleRoadsRequest } from './overture';
import { MAX_PLAN_DISTANCE_KM, solvePlanRequest } from '../src/workers/optimizer.worker';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface ApiPlanRequestBody {
  requestType: 'polygon' | 'gap_fill' | 'navigate_ab';
  mode: 'bike' | 'walk';
  polygon?: LatLng[];
  startPoint?: LatLng;
  endPoint?: LatLng;
  targetDistanceKm?: number;
  bufferMeters?: number;
  safety?: string;
  avoidCompleted?: boolean;
  closeLoop?: boolean;
  penaltyMultiplier?: number;
  activityPaths?: [number, number][][];
}

const MAX_POLYGON_DIAG_KM = 4.5;
const MAX_NAVIGATE_STRAIGHT_KM = 16;

function haversineKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

function createCirclePolygon(center: LatLng, radiusKm: number, steps = 24): LatLng[] {
  const latDeg = radiusKm / 111.32;
  const lngDeg = radiusKm / (111.32 * Math.max(0.1, Math.cos((center.lat * Math.PI) / 180)));
  const pts: LatLng[] = [];
  for (let i = 0; i < steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    pts.push({
      lat: center.lat + Math.sin(angle) * latDeg,
      lng: center.lng + Math.cos(angle) * lngDeg,
    });
  }
  return pts;
}

/**
 * Validates request geometry and enforces the 20 km max path guard before hitting Overpass or the LP solver.
 */
export function validatePlanRequest(body: ApiPlanRequestBody): string | null {
  if (!body || !['polygon', 'gap_fill', 'navigate_ab'].includes(body.requestType)) {
    return 'Invalid requestType.';
  }
  if (body.mode !== 'walk' && body.mode !== 'bike') {
    return 'Invalid mode (expected walk or bike).';
  }

  if (body.requestType === 'gap_fill') {
    if (!body.startPoint) return 'Missing startPoint for gap_fill.';
    const km = Number(body.targetDistanceKm);
    if (!Number.isFinite(km) || km <= 0) return 'Invalid targetDistanceKm.';
    if (km > MAX_PLAN_DISTANCE_KM) {
      return `Maximum route length is ${MAX_PLAN_DISTANCE_KM} km (requested ${km} km).`;
    }
    return null;
  }

  if (body.requestType === 'navigate_ab') {
    if (!body.startPoint || !body.endPoint) {
      return 'Missing startPoint or endPoint for navigate_ab.';
    }
    const straightKm = haversineKm(body.startPoint, body.endPoint);
    if (straightKm > MAX_NAVIGATE_STRAIGHT_KM) {
      return `Destination is too far (${straightKm.toFixed(1)} km straight-line; max route is ${MAX_PLAN_DISTANCE_KM} km).`;
    }
    return null;
  }

  // polygon (Draw Area)
  if (!Array.isArray(body.polygon) || body.polygon.length < 3) {
    return 'At least 3 polygon points are required.';
  }
  let minLat = 90,
    maxLat = -90,
    minLng = 180,
    maxLng = -180;
  for (const p of body.polygon) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  const diagKm = haversineKm({ lat: minLat, lng: minLng }, { lat: maxLat, lng: maxLng });
  if (diagKm > MAX_POLYGON_DIAG_KM) {
    return `Drawn area is too wide (${diagKm.toFixed(1)} km across; max route is ${MAX_PLAN_DISTANCE_KM} km). Please draw a smaller area.`;
  }
  return null;
}

function computePlanBbox(
  body: ApiPlanRequestBody,
  polygon: LatLng[],
): [number, number, number, number] {
  if (body.requestType === 'navigate_ab' && body.startPoint && body.endPoint) {
    const pad = 0.008;
    return [
      Math.min(body.startPoint.lat, body.endPoint.lat) - pad,
      Math.min(body.startPoint.lng, body.endPoint.lng) - pad,
      Math.max(body.startPoint.lat, body.endPoint.lat) + pad,
      Math.max(body.startPoint.lng, body.endPoint.lng) + pad,
    ];
  }
  let minLat = 90;
  let maxLat = -90;
  let minLng = 180;
  let maxLng = -180;
  for (const p of polygon) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  const pad = 0.002;
  return [minLat - pad, minLng - pad, maxLat + pad, maxLng + pad];
}

function buildOverpassQueryForPlan(
  body: ApiPlanRequestBody,
  bboxArr: [number, number, number, number],
): string {
  const [s, w, n, e] = bboxArr;
  const bbox = `${s.toFixed(5)},${w.toFixed(5)},${n.toFixed(5)},${e.toFixed(5)}`;

  // Respect bike safety modes matching src/api/overpass.ts
  if (body.mode === 'bike') {
    if (body.safety === 'safe') {
      return `[out:json][timeout:25];
(
  way["highway"~"^(secondary|tertiary|unclassified|residential|living_street|pedestrian|cycleway)$"]["access"!="private"]["area"!="yes"](${bbox});
  way["cycleway"]["access"!="private"]["area"!="yes"](${bbox});
  way["highway"="primary"]["cycleway"]["access"!="private"]["area"!="yes"](${bbox});
);
(._;>;);
out body;`;
    }
    if (body.safety === 'strict') {
      return `[out:json][timeout:25];
(
  way["highway"="cycleway"]["access"!="private"]["area"!="yes"](${bbox});
  way["cycleway"]["access"!="private"]["area"!="yes"](${bbox});
  way["bicycle_road"="yes"]["access"!="private"]["area"!="yes"](${bbox});
);
(._;>;);
out body;`;
    }
  }

  // Street centerlines only — excludes footway (sidewalks/crosswalks), service (driveways/parking),
  // path, track, and steps so walking routes cover every street once instead of both sidewalks.
  const highwayFilter =
    body.mode === 'walk'
      ? 'primary|secondary|tertiary|unclassified|residential|living_street|pedestrian'
      : 'primary|secondary|tertiary|unclassified|residential|living_street|pedestrian|cycleway';

  const modeAccessGuard = body.mode === 'walk' ? '["foot"!="no"]' : '["bicycle"!="no"]';

  return `[out:json][timeout:25];
way["highway"~"^(${highwayFilter})$"]["access"!="private"]["area"!="yes"]${modeAccessGuard}(${bbox});
(._;>;);
out body;`;
}

const MAX_PLANNER_DB_ROWS = 80;
const MAX_PLANNER_ACTIVITY_POINTS = 12_000;

/**
 * Clips [lng, lat][] activity tracks to the planning bbox [minLat, minLng, maxLat, maxLng]
 * and bounds total points so buildActivitySegmentGrid stays well within Worker CPU/RAM limits.
 */
function clipPathToBbox(
  coords: [number, number][],
  bboxArr: [number, number, number, number],
  remainingBudget: number,
): [number, number][][] {
  if (remainingBudget < 2 || coords.length < 2) return [];
  const pad = 0.003;
  const minLat = bboxArr[0] - pad;
  const minLng = bboxArr[1] - pad;
  const maxLat = bboxArr[2] + pad;
  const maxLng = bboxArr[3] + pad;

  const runs: [number, number][][] = [];
  let cur: [number, number][] = [];
  let used = 0;

  for (let i = 0; i < coords.length && used < remainingBudget; i++) {
    const pt = coords[i];
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lng = pt[0];
    const lat = pt[1];
    const inside = lat >= minLat && lat <= maxLat && lng >= minLng && lng <= maxLng;
    if (inside) {
      if (cur.length === 0 && i > 0) {
        const prev = coords[i - 1];
        if (Array.isArray(prev) && prev.length >= 2) {
          cur.push(prev);
          used++;
        }
      }
      cur.push(pt);
      used++;
    } else if (cur.length > 0) {
      cur.push(pt);
      used++;
      if (cur.length >= 2) runs.push(cur);
      cur = [];
    }
  }
  if (cur.length >= 2) runs.push(cur);
  return runs;
}

function clipPathsToBbox(
  rawPaths: [number, number][][],
  bboxArr: [number, number, number, number],
): [number, number][][] {
  const out: [number, number][][] = [];
  let remaining = MAX_PLANNER_ACTIVITY_POINTS;
  for (const path of rawPaths) {
    if (remaining < 2) break;
    const runs = clipPathToBbox(path, bboxArr, remaining);
    for (const run of runs) {
      out.push(run);
      remaining -= run.length;
    }
  }
  return out;
}

async function loadUserActivityPaths(
  request: Request,
  db: D1Database,
  bboxArr: [number, number, number, number],
): Promise<[number, number][][]> {
  const user = await getAuthenticatedUser(request, db);
  if (!user) return [];

  const pad = 0.004;
  const minLat = bboxArr[0] - pad;
  const minLng = bboxArr[1] - pad;
  const maxLat = bboxArr[2] + pad;
  const maxLng = bboxArr[3] + pad;

  let results: Array<{ coordinates_json: string }> = [];
  try {
    const q = await db
      .prepare(
        `SELECT coordinates_json
         FROM activities
         WHERE user_id = ?
           AND (
             min_lat IS NULL
             OR (max_lat >= ? AND min_lat <= ? AND max_lng >= ? AND min_lng <= ?)
           )
         ORDER BY started_at DESC, created_at DESC
         LIMIT ?`,
      )
      .bind(user.id, minLat, maxLat, minLng, maxLng, MAX_PLANNER_DB_ROWS)
      .all<{ coordinates_json: string }>();
    results = q.results || [];
  } catch {
    // Graceful fallback if migration 0004 hasn't applied yet (still strictly bounded by LIMIT)
    const q = await db
      .prepare(
        `SELECT coordinates_json
         FROM activities
         WHERE user_id = ?
         ORDER BY started_at DESC, created_at DESC
         LIMIT ?`,
      )
      .bind(user.id, MAX_PLANNER_DB_ROWS)
      .all<{ coordinates_json: string }>();
    results = q.results || [];
  }

  const paths: [number, number][][] = [];
  let remaining = MAX_PLANNER_ACTIVITY_POINTS;
  for (const row of results) {
    if (remaining < 2) break;
    try {
      const coords = JSON.parse(row.coordinates_json) as [number, number][];
      if (!Array.isArray(coords) || coords.length < 2) continue;
      const runs = clipPathToBbox(coords, bboxArr, remaining);
      for (const run of runs) {
        paths.push(run);
        remaining -= run.length;
      }
    } catch {
      // ignore corrupted row
    }
  }
  return paths;
}

export async function handlePlanRequest(
  request: Request,
  db: D1Database,
  ctx: ExecutionContext,
): Promise<Response> {
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const origin = request.headers.get('Origin');
  if (origin && !isAllowedOrigin(origin, request.url)) {
    return Response.json({ error: 'Forbidden origin' }, { status: 403 });
  }

  let body: ApiPlanRequestBody;
  try {
    body = (await request.json()) as ApiPlanRequestBody;
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const validationError = validatePlanRequest(body);
  if (validationError) {
    return Response.json({ error: validationError, code: 'LIMIT_EXCEEDED' }, { status: 400 });
  }

  const polygon: LatLng[] =
    body.requestType === 'gap_fill' && body.startPoint
      ? createCirclePolygon(
          body.startPoint,
          Math.max(0.35, Math.min(3.5, (body.targetDistanceKm || 5) / 3.2)),
        )
      : body.polygon || [];

  const bboxArr = computePlanBbox(body, polygon);
  const normalizedSafety: 'any' | 'safe' | 'strict' =
    body.safety === 'any' || body.safety === 'safe' || body.safety === 'strict'
      ? body.safety
      : body.mode === 'bike'
        ? 'safe'
        : 'any';

  // 1. Primary street-graph provider: Overture Maps PMTiles via Worker's 7-day edge cache
  const fetchRoadGraph = async (): Promise<{
    data: { elements?: unknown[] } | null;
    source: string;
    status: number;
  }> => {
    try {
      const overtureReq = new Request(new URL('/api/roads', request.url).toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bbox: bboxArr,
          mode: body.mode,
          safety: normalizedSafety,
        }),
      });
      const overtureRes = await handleRoadsRequest(overtureReq, ctx);
      if (overtureRes.ok) {
        const overtureData = (await overtureRes.json()) as {
          elements?: unknown[];
          release?: string;
        };
        if (Array.isArray(overtureData.elements) && overtureData.elements.length >= 4) {
          return {
            data: overtureData,
            source:
              overtureRes.headers.get('X-Rotas-Road-Source') ||
              `overture:${overtureData.release || 'latest'}`,
            status: 200,
          };
        }
      }
    } catch (err) {
      console.warn('[planner] Overture primary failed, falling back to Overpass:', err);
    }

    // 2. Fallback: edge-cached Overpass proxy (e.g. if bbox exceeds 36 Overture z14 tiles or sparse region)
    const query = buildOverpassQueryForPlan(body, bboxArr);
    const overpassReq = new Request(new URL('/api/overpass', request.url).toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'data=' + encodeURIComponent(query),
    });
    const overpassRes = await handleOverpassRequest(overpassReq, ctx);
    if (!overpassRes.ok) {
      return { data: null, source: 'overpass', status: overpassRes.status };
    }
    const overpassData = (await overpassRes.json()) as { elements?: unknown[] };
    return { data: overpassData, source: 'overpass', status: 200 };
  };

  const needsActivities = body.avoidCompleted !== false || body.requestType === 'navigate_ab';
  const clientProvidedPaths = Array.isArray(body.activityPaths);

  const [roadResult, cloudPaths] = await Promise.all([
    fetchRoadGraph(),
    needsActivities && !clientProvidedPaths
      ? loadUserActivityPaths(request, db, bboxArr)
      : Promise.resolve([] as [number, number][][]),
  ]);

  if (!roadResult.data) {
    return Response.json(
      { error: `Failed to fetch street map data (HTTP ${roadResult.status}).` },
      { status: 502 },
    );
  }

  const overpassData = roadResult.data;
  const activityPaths = !needsActivities
    ? []
    : clientProvidedPaths
      ? clipPathsToBbox(body.activityPaths!, bboxArr)
      : cloudPaths;

  const solved = solvePlanRequest({
    requestType: body.requestType,
    polygon,
    startPoint: body.startPoint,
    endPoint: body.endPoint,
    targetDistanceKm: body.targetDistanceKm,
    mode: body.mode,
    overpassData,
    bufferMeters: body.bufferMeters ?? 20,
    safety: body.safety ?? 'safe',
    avoidCompleted: body.avoidCompleted ?? true,
    closeLoop: body.closeLoop ?? true,
    penaltyMultiplier: body.penaltyMultiplier ?? 5,
    activityPaths,
    maxDistanceKm: MAX_PLAN_DISTANCE_KM,
  });

  if (solved.type === 'error' || !solved.path || solved.path.length < 2) {
    return Response.json(
      { error: solved.message || 'Could not generate a route.', code: solved.code },
      { status: solved.code === 'AREA_TOO_WIDE' || solved.code === 'TOO_LONG' ? 400 : 422 },
    );
  }

  const distanceKm = solved.distance ?? 0;
  const speedKmh = body.mode === 'bike' ? 16 : 5;
  const estimatedMinutes = Math.max(1, Math.round((distanceKm / speedKmh) * 60));

  const name =
    body.requestType === 'gap_fill'
      ? `${body.targetDistanceKm} km gap fill`
      : body.requestType === 'navigate_ab'
        ? 'Novelty navigation'
        : 'Area exploration';

  return Response.json(
    {
      name,
      path: solved.path,
      distanceKm,
      newKm: solved.newDistance ?? 0,
      repeatKm: solved.repeatedDistance ?? 0,
      estimatedMinutes,
    },
    {
      headers: {
        'X-Rotas-Road-Source': roadResult.source,
      },
    },
  );
}
