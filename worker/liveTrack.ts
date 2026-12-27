import { getAuthenticatedUser } from './auth';

const TOKEN_REGEX = /^[A-Za-z0-9_-]{43}$/;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours hard max

const PRIVACY_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Generates a 256-bit cryptographically random capability token (43 base64url chars, ~10^77 keyspace).
 */
function generateSecureToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function jsonPrivacy(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: PRIVACY_HEADERS });
}

interface LiveTrackRow {
  token_hash: string;
  user_id: string;
  sport: string;
  route_name: string | null;
  lat: number | null;
  lng: number | null;
  distance_km: number;
  elapsed_sec: number;
  is_paused: number;
  trail_json: string;
  is_active: number;
  updated_at: string;
  expires_at: string;
}

export async function handleLiveTrackRequest(
  request: Request,
  db: D1Database,
  pathname: string,
): Promise<Response> {
  const suffix = pathname.replace(/^\/api\/live-track\/?/, '');
  const token = suffix ? decodeURIComponent(suffix) : '';

  // POST /api/live-track -> create a new 256-bit unguessable live-tracking session
  if (request.method === 'POST' && !token) {
    const user = await getAuthenticatedUser(request, db);
    if (!user) {
      return jsonPrivacy({ error: 'Authentication required.' }, 401);
    }

    let body: {
      sport?: string;
      routeName?: string | null;
      lat?: number;
      lng?: number;
    } = {};
    try {
      body = (await request.json()) as typeof body;
    } catch {
      // optional body
    }

    const rawToken = generateSecureToken();
    const tokenHash = await sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    const sport = body.sport === 'bike' ? 'bike' : body.sport === 'run' ? 'run' : 'walk';
    const routeName = typeof body.routeName === 'string' ? body.routeName.slice(0, 120) : null;
    const lat = typeof body.lat === 'number' && Number.isFinite(body.lat) ? body.lat : null;
    const lng = typeof body.lng === 'number' && Number.isFinite(body.lng) ? body.lng : null;

    // Prune expired sessions opportunistically
    await db
      .prepare(`DELETE FROM live_tracking_sessions WHERE expires_at < datetime('now')`)
      .run()
      .catch(() => {});

    await db
      .prepare(
        `INSERT INTO live_tracking_sessions
          (token_hash, user_id, sport, route_name, lat, lng, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(tokenHash, user.id, sport, routeName, lat, lng, expiresAt)
      .run();

    return jsonPrivacy(
      {
        token: rawToken,
        shareUrl: `https://www.rotas.cc/track/${rawToken}`,
        expiresAt,
      },
      201,
    );
  }

  // All token-scoped endpoints validate strict 256-bit base64url format first
  if (!TOKEN_REGEX.test(token)) {
    return jsonPrivacy({ error: 'Live tracking session not found.' }, 404);
  }

  const tokenHash = await sha256Hex(token);

  // GET /api/live-track/:token -> public capability read (no login needed for recipient)
  if (request.method === 'GET') {
    const row = await db
      .prepare(
        `SELECT token_hash, sport, route_name, lat, lng, distance_km, elapsed_sec,
                is_paused, trail_json, is_active, updated_at, expires_at
         FROM live_tracking_sessions
         WHERE token_hash = ?`,
      )
      .bind(tokenHash)
      .first<LiveTrackRow>();

    if (!row || row.is_active !== 1 || new Date(row.expires_at).getTime() <= Date.now()) {
      return jsonPrivacy({ error: 'Live tracking session ended or not found.' }, 404);
    }

    let trail: [number, number][] = [];
    try {
      const parsed = JSON.parse(row.trail_json) as [number, number][];
      if (Array.isArray(parsed)) trail = parsed;
    } catch {
      trail = [];
    }

    return jsonPrivacy({
      sport: row.sport,
      routeName: row.route_name,
      lat: row.lat,
      lng: row.lng,
      distanceKm: row.distance_km,
      elapsedSec: row.elapsed_sec,
      isPaused: row.is_paused === 1,
      trail,
      updatedAt: row.updated_at,
      expiresAt: row.expires_at,
    });
  }

  // PUT /api/live-track/:token -> authenticated owner updates live location & stats
  if (request.method === 'PUT') {
    const user = await getAuthenticatedUser(request, db);
    if (!user) return jsonPrivacy({ error: 'Authentication required.' }, 401);

    let body: {
      lat?: number;
      lng?: number;
      distanceKm?: number;
      elapsedSec?: number;
      isPaused?: boolean;
      trail?: [number, number][];
    };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return jsonPrivacy({ error: 'Invalid JSON body.' }, 400);
    }

    const lat = typeof body.lat === 'number' && Number.isFinite(body.lat) ? body.lat : null;
    const lng = typeof body.lng === 'number' && Number.isFinite(body.lng) ? body.lng : null;
    const distanceKm =
      typeof body.distanceKm === 'number' && Number.isFinite(body.distanceKm)
        ? Math.max(0, body.distanceKm)
        : 0;
    const elapsedSec =
      typeof body.elapsedSec === 'number' && Number.isFinite(body.elapsedSec)
        ? Math.max(0, Math.round(body.elapsedSec))
        : 0;
    const isPaused = body.isPaused ? 1 : 0;
    const trail = Array.isArray(body.trail) ? body.trail.slice(-250) : [];

    const result = await db
      .prepare(
        `UPDATE live_tracking_sessions
         SET lat = COALESCE(?, lat),
             lng = COALESCE(?, lng),
             distance_km = ?,
             elapsed_sec = ?,
             is_paused = ?,
             trail_json = ?,
             updated_at = datetime('now')
         WHERE token_hash = ? AND user_id = ? AND is_active = 1`,
      )
      .bind(lat, lng, distanceKm, elapsedSec, isPaused, JSON.stringify(trail), tokenHash, user.id)
      .run();

    if (!result.meta.changes) {
      return jsonPrivacy({ error: 'Session not found or already ended.' }, 404);
    }
    return jsonPrivacy({ ok: true });
  }

  // DELETE /api/live-track/:token -> authenticated owner revokes & wipes coordinates immediately
  if (request.method === 'DELETE') {
    const user = await getAuthenticatedUser(request, db);
    if (!user) return jsonPrivacy({ error: 'Authentication required.' }, 401);

    await db
      .prepare(
        `UPDATE live_tracking_sessions
         SET is_active = 0, lat = NULL, lng = NULL, trail_json = '[]', updated_at = datetime('now')
         WHERE token_hash = ? AND user_id = ?`,
      )
      .bind(tokenHash, user.id)
      .run();

    return jsonPrivacy({ ok: true });
  }

  return jsonPrivacy({ error: 'Method not allowed.' }, 405);
}
