import { getAuthenticatedUser } from './auth';

export interface StravaEnv {
  DB: D1Database;
  STRAVA_CLIENT_ID?: string;
  STRAVA_CLIENT_SECRET?: string;
  STRAVA_WEBHOOK_VERIFY_TOKEN?: string;
  STRAVA_WEBHOOK_SUBSCRIPTION_ID?: string;
}

interface StravaConnectionRow {
  user_id: string;
  athlete_id: number;
  access_token: string;
  refresh_token: string;
  expires_at: number;
  scope: string | null;
  connected_at: string;
}

export interface StravaWebhookEvent {
  aspect_type: 'create' | 'update' | 'delete';
  event_time: number;
  object_id: number;
  object_type: 'activity' | 'athlete';
  owner_id: number;
  subscription_id: number;
  updates?: Record<string, unknown>;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function decodePolyline(encoded: string): [number, number][] {
  const coords: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dlat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dlat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dlng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dlng;

    // GeoJSON [lng, lat]
    coords.push([lng / 1e5, lat / 1e5]);
  }
  return coords;
}

export function mapStravaSport(sportType?: string | null): 'bike' | 'run' | 'walk' {
  const s = (sportType || '').toLowerCase();
  if (
    s.includes('ride') ||
    s.includes('bike') ||
    s.includes('cycl') ||
    s.includes('velomobile') ||
    s.includes('handcycle')
  ) {
    return 'bike';
  }
  if (s.includes('run')) {
    return 'run';
  }
  return 'walk';
}

function computeBbox(coords: [number, number][]): {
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
  for (const [lng, lat] of coords) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    found = true;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  return found ? { minLat, maxLat, minLng, maxLng } : null;
}

async function signState(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function ensureFreshAccessToken(
  env: StravaEnv,
  conn: StravaConnectionRow,
): Promise<string | null> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (conn.expires_at > nowSec + 120) {
    return conn.access_token;
  }
  if (!env.STRAVA_CLIENT_ID || !env.STRAVA_CLIENT_SECRET) return null;

  const res = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: env.STRAVA_CLIENT_ID,
      client_secret: env.STRAVA_CLIENT_SECRET,
      grant_type: 'refresh_token',
      refresh_token: conn.refresh_token,
    }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_at?: number;
  };
  if (!data.access_token || !data.refresh_token || !data.expires_at) return null;

  await env.DB.prepare(
    `UPDATE strava_connections
     SET access_token = ?, refresh_token = ?, expires_at = ?, updated_at = datetime('now')
     WHERE user_id = ?`,
  )
    .bind(data.access_token, data.refresh_token, data.expires_at, conn.user_id)
    .run();

  return data.access_token;
}

export async function processStravaWebhookEvent(
  env: StravaEnv,
  event: StravaWebhookEvent,
): Promise<{ ok: boolean; action: string }> {
  if (event.object_type !== 'activity') {
    return { ok: true, action: 'ignored_non_activity' };
  }

  const conn = await env.DB.prepare(
    `SELECT user_id, athlete_id, access_token, refresh_token, expires_at, scope, connected_at
     FROM strava_connections
     WHERE athlete_id = ?`,
  )
    .bind(event.owner_id)
    .first<StravaConnectionRow>();

  if (!conn) {
    return { ok: true, action: 'unknown_athlete' };
  }

  const activityId = `strava-${event.object_id}`;

  if (event.aspect_type === 'delete') {
    await env.DB.prepare(`DELETE FROM activities WHERE user_id = ? AND id = ?`)
      .bind(conn.user_id, activityId)
      .run();
    return { ok: true, action: 'deleted' };
  }

  const accessToken = await ensureFreshAccessToken(env, conn);
  if (!accessToken) {
    return { ok: false, action: 'token_refresh_failed' };
  }

  const [metaRes, streamRes] = await Promise.all([
    fetch(`https://www.strava.com/api/v3/activities/${event.object_id}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    }),
    fetch(
      `https://www.strava.com/api/v3/activities/${event.object_id}/streams?keys=latlng&key_by_type=true`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    ),
  ]);

  if (!metaRes.ok || !streamRes.ok) {
    return { ok: false, action: 'strava_fetch_failed' };
  }

  const meta = (await metaRes.json()) as {
    name?: string;
    sport_type?: string;
    type?: string;
    start_date?: string;
  };
  const streams = (await streamRes.json()) as {
    latlng?: { data?: [number, number][] };
  };

  const latlngs = streams?.latlng?.data;
  if (!Array.isArray(latlngs) || latlngs.length < 2) {
    return { ok: true, action: 'no_gps_stream' };
  }

  // Convert Strava [lat, lng] -> GeoJSON [lng, lat]
  const coordinates: [number, number][] = latlngs.map(([lat, lng]) => [lng, lat]);
  const bbox = computeBbox(coordinates);
  const sport = mapStravaSport(meta.sport_type || meta.type);
  const name = (meta.name || `Strava ${event.object_id}`).slice(0, 200);
  const startedAt = meta.start_date || new Date(event.event_time * 1000).toISOString();

  await env.DB.prepare(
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
       max_lng = excluded.max_lng`,
  )
    .bind(
      activityId,
      conn.user_id,
      name,
      sport,
      startedAt,
      JSON.stringify(coordinates),
      bbox?.minLat ?? null,
      bbox?.maxLat ?? null,
      bbox?.minLng ?? null,
      bbox?.maxLng ?? null,
    )
    .run();

  return { ok: true, action: 'upserted' };
}

export async function handleStravaWebhookRequest(
  request: Request,
  env: StravaEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  const url = new URL(request.url);

  // 1. Strava subscription verification handshake (GET)
  if (request.method === 'GET') {
    const mode = url.searchParams.get('hub.mode');
    const verifyToken = url.searchParams.get('hub.verify_token') || '';
    const challenge = url.searchParams.get('hub.challenge') || '';

    if (!env.STRAVA_WEBHOOK_VERIFY_TOKEN) {
      return Response.json({ error: 'Strava webhook not configured.' }, { status: 503 });
    }
    if (
      mode !== 'subscribe' ||
      !challenge ||
      !timingSafeEqual(verifyToken, env.STRAVA_WEBHOOK_VERIFY_TOKEN)
    ) {
      return Response.json({ error: 'Forbidden' }, { status: 403 });
    }
    return Response.json({ 'hub.challenge': challenge }, { status: 200 });
  }

  // 2. Strava webhook event delivery (POST — must respond < 2s)
  if (request.method === 'POST') {
    let event: StravaWebhookEvent;
    try {
      event = (await request.json()) as StravaWebhookEvent;
    } catch {
      return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
    }

    if (
      env.STRAVA_WEBHOOK_SUBSCRIPTION_ID &&
      String(event.subscription_id) !== env.STRAVA_WEBHOOK_SUBSCRIPTION_ID
    ) {
      return Response.json({ error: 'Invalid subscription_id' }, { status: 403 });
    }

    ctx.waitUntil(
      processStravaWebhookEvent(env, event).catch((err) => {
        console.error('[StravaWebhook] background processing error:', err);
      }),
    );

    return Response.json({ received: true }, { status: 200 });
  }

  return Response.json({ error: 'Method not allowed' }, { status: 405 });
}

export async function handleStravaAuthRequest(
  request: Request,
  env: StravaEnv,
  pathname: string,
): Promise<Response> {
  const url = new URL(request.url);
  const configured = Boolean(env.STRAVA_CLIENT_ID && env.STRAVA_CLIENT_SECRET);

  if (pathname === '/api/strava/status' && request.method === 'GET') {
    const user = await getAuthenticatedUser(request, env.DB);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    const row = await env.DB.prepare(
      `SELECT athlete_id, connected_at FROM strava_connections WHERE user_id = ?`,
    )
      .bind(user.id)
      .first<{ athlete_id: number; connected_at: string }>();

    return Response.json({
      configured,
      connected: Boolean(row),
      athleteId: row?.athlete_id ?? null,
      connectedAt: row?.connected_at ?? null,
    });
  }

  if (pathname === '/api/strava/connect' && request.method === 'GET') {
    if (!configured || !env.STRAVA_CLIENT_ID || !env.STRAVA_CLIENT_SECRET) {
      return Response.json(
        { error: 'Strava OAuth is not configured on the server.' },
        { status: 503 },
      );
    }
    const user = await getAuthenticatedUser(request, env.DB);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const platform = url.searchParams.get('platform') === 'mobile' ? 'mobile' : 'web';
    const statePayload = `${user.id}:${platform}:${Date.now()}`;
    const sig = await signState(statePayload, env.STRAVA_CLIENT_SECRET);
    const state = `${statePayload}:${sig}`;
    const redirectUri = `${url.origin}/api/strava/callback`;

    const authUrl = new URL('https://www.strava.com/oauth/authorize');
    authUrl.searchParams.set('client_id', env.STRAVA_CLIENT_ID);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('approval_prompt', 'auto');
    authUrl.searchParams.set('scope', 'activity:read_all');
    authUrl.searchParams.set('state', state);

    if (url.searchParams.get('format') === 'json') {
      return Response.json({ url: authUrl.toString() });
    }

    return Response.redirect(authUrl.toString(), 302);
  }

  if (pathname === '/api/strava/callback' && request.method === 'GET') {
    if (!configured || !env.STRAVA_CLIENT_ID || !env.STRAVA_CLIENT_SECRET) {
      return Response.json({ error: 'Strava OAuth is not configured.' }, { status: 503 });
    }
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state') || '';
    const parts = state.split(':');
    if (!code || parts.length !== 4) {
      return Response.json({ error: 'Invalid OAuth callback parameters.' }, { status: 400 });
    }
    const [userId, platform, tsStr, sig] = parts;
    const expectedSig = await signState(`${userId}:${platform}:${tsStr}`, env.STRAVA_CLIENT_SECRET);
    const ageMs = Date.now() - Number(tsStr);
    if (!timingSafeEqual(sig, expectedSig) || !Number.isFinite(ageMs) || ageMs > 15 * 60_000) {
      return Response.json({ error: 'Invalid or expired OAuth state.' }, { status: 403 });
    }

    const tokenRes = await fetch('https://www.strava.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: env.STRAVA_CLIENT_ID,
        client_secret: env.STRAVA_CLIENT_SECRET,
        code,
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenRes.ok) {
      return Response.json({ error: 'Failed to exchange Strava OAuth code.' }, { status: 502 });
    }

    const tokenData = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_at?: number;
      athlete?: { id?: number };
    };
    const athleteId = tokenData.athlete?.id;
    if (
      !tokenData.access_token ||
      !tokenData.refresh_token ||
      !tokenData.expires_at ||
      !athleteId
    ) {
      return Response.json({ error: 'Incomplete token response from Strava.' }, { status: 502 });
    }

    await env.DB.prepare(
      `INSERT INTO strava_connections (user_id, athlete_id, access_token, refresh_token, expires_at, scope)
       VALUES (?, ?, ?, ?, ?, 'activity:read_all')
       ON CONFLICT(user_id) DO UPDATE SET
         athlete_id = excluded.athlete_id,
         access_token = excluded.access_token,
         refresh_token = excluded.refresh_token,
         expires_at = excluded.expires_at,
         updated_at = datetime('now')`,
    )
      .bind(
        userId,
        athleteId,
        tokenData.access_token,
        tokenData.refresh_token,
        tokenData.expires_at,
      )
      .run();

    if (platform === 'mobile') {
      const deepLink = 'rotas://settings?strava=connected';
      const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Strava connected — Rotas</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #F7F4EE; color: #1C1B18; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; text-align: center; }
    .card { background: #FFFFFF; border: 1px solid #E6E0D6; border-radius: 16px; padding: 28px 24px; max-width: 340px; width: 100%; }
    h1 { font-size: 20px; margin: 0 0 8px; }
    p { font-size: 14px; color: #66625A; margin: 0 0 20px; }
    a.btn { display: inline-block; background: #3F5E45; color: #FFFFFF; text-decoration: none; font-weight: 700; font-size: 15px; padding: 12px 24px; border-radius: 999px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Strava connected!</h1>
    <p>New rides, runs, and walks will now sync automatically to Rotas.</p>
    <a class="btn" href="${deepLink}">Open Rotas</a>
  </div>
  <script>window.location.replace(${JSON.stringify(deepLink)});</script>
</body>
</html>`;
      return new Response(html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    return Response.redirect(`${url.origin}/?strava=connected`, 302);
  }

  if (pathname === '/api/strava/disconnect' && request.method === 'POST') {
    const user = await getAuthenticatedUser(request, env.DB);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    await env.DB.prepare(`DELETE FROM strava_connections WHERE user_id = ?`).bind(user.id).run();
    return Response.json({ disconnected: true });
  }

  /**
   * Batched historical Strava backfill (100 activities per 1 Strava API read call using
   * `map.summary_polyline`, so 2,000-3,000 activities take only 20-30 API reads instead of
   * exhausting Strava's 1,000/day read limit).
   */
  if (pathname === '/api/strava/backfill' && request.method === 'POST') {
    if (!configured || !env.STRAVA_CLIENT_ID || !env.STRAVA_CLIENT_SECRET) {
      return Response.json({ error: 'Strava OAuth is not configured.' }, { status: 503 });
    }
    const user = await getAuthenticatedUser(request, env.DB);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    let body: { page?: number; perPage?: number } = {};
    try {
      body = (await request.json()) as { page?: number; perPage?: number };
    } catch {
      body = {};
    }
    const page = Math.max(1, Math.min(200, Math.floor(Number(body.page) || 1)));
    const perPage = Math.max(10, Math.min(200, Math.floor(Number(body.perPage) || 100)));

    const conn = await env.DB.prepare(
      `SELECT user_id, athlete_id, access_token, refresh_token, expires_at, scope, connected_at
       FROM strava_connections
       WHERE user_id = ?`,
    )
      .bind(user.id)
      .first<StravaConnectionRow>();
    if (!conn) {
      return Response.json({ error: 'Strava account is not connected.' }, { status: 400 });
    }

    const accessToken = await ensureFreshAccessToken(env, conn);
    if (!accessToken) {
      return Response.json({ error: 'Failed to refresh Strava access token.' }, { status: 502 });
    }

    const listRes = await fetch(
      `https://www.strava.com/api/v3/athlete/activities?page=${page}&per_page=${perPage}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );

    if (listRes.status === 429) {
      const retryAfterSec = Number(listRes.headers.get('Retry-After')) || 900;
      return Response.json(
        {
          rateLimited: true,
          retryAfterSec,
          error: 'Strava rate limit reached. Pause and resume shortly.',
        },
        { status: 429 },
      );
    }
    if (!listRes.ok) {
      return Response.json({ error: `Strava API returned ${listRes.status}.` }, { status: 502 });
    }

    const rawActivities = (await listRes.json()) as Array<{
      id: number;
      name?: string;
      sport_type?: string;
      type?: string;
      start_date?: string;
      map?: { summary_polyline?: string | null };
    }>;

    const stmts: D1PreparedStatement[] = [];
    let skippedNoGps = 0;

    for (const act of rawActivities) {
      const poly = act.map?.summary_polyline;
      if (!poly || poly.length < 2) {
        skippedNoGps += 1;
        continue;
      }
      const coordinates = decodePolyline(poly);
      if (coordinates.length < 2) {
        skippedNoGps += 1;
        continue;
      }
      const bbox = computeBbox(coordinates);
      const sport = mapStravaSport(act.sport_type || act.type);
      const name = (act.name || `Strava ${act.id}`).slice(0, 200);
      const startedAt = act.start_date || new Date().toISOString();
      const activityId = `strava-${act.id}`;

      stmts.push(
        env.DB.prepare(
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
             max_lng = excluded.max_lng`,
        ).bind(
          activityId,
          user.id,
          name,
          sport,
          startedAt,
          JSON.stringify(coordinates),
          bbox?.minLat ?? null,
          bbox?.maxLat ?? null,
          bbox?.minLng ?? null,
          bbox?.maxLng ?? null,
        ),
      );
    }

    // D1 batch limit is generous, chunk by 25 for safe SQLite parameter counts
    for (let i = 0; i < stmts.length; i += 25) {
      await env.DB.batch(stmts.slice(i, i + 25));
    }

    return Response.json({
      page,
      fetched: rawActivities.length,
      imported: stmts.length,
      skippedNoGps,
      hasMore: rawActivities.length >= perPage,
      rateLimitUsage: listRes.headers.get('X-ReadRateLimit-Usage') || null,
      rateLimitLimit: listRes.headers.get('X-ReadRateLimit-Limit') || null,
    });
  }

  return Response.json({ error: 'Not found' }, { status: 404 });
}
