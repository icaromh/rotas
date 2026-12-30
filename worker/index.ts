import { handleOverpassRequest, isAllowedOrigin } from './overpass';
import { handleNeighborhoodsRequest, handleRoadsRequest } from './overture';
import { handleAuthRequest } from './auth';
import { handleActivitiesRequest } from './activities';
import { handleCoverageRequest } from './coverage';
import { handleGamificationRequest } from './gamification';
import { handlePlanRequest } from './planner';
import { handleLiveTrackRequest } from './liveTrack';
import { handleStravaAuthRequest, handleStravaWebhookRequest } from './strava';

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  AUTH_RATE_LIMITER?: RateLimit;
  PLAN_RATE_LIMITER?: RateLimit;
  STRAVA_CLIENT_ID?: string;
  STRAVA_CLIENT_SECRET?: string;
  STRAVA_WEBHOOK_VERIFY_TOKEN?: string;
  STRAVA_WEBHOOK_SUBSCRIPTION_ID?: string;
}

async function checkRateLimit(
  limiter: RateLimit | undefined,
  key: string,
): Promise<Response | null> {
  if (!limiter) return null;
  const { success } = await limiter.limit({ key });
  if (!success) {
    return Response.json(
      { error: 'Too many requests. Please try again in a minute.' },
      { status: 429, headers: { 'Retry-After': '60' } },
    );
  }
  return null;
}

export function buildCorsHeaders(request: Request): Headers {
  const origin = request.headers.get('Origin');
  const headers = new Headers();
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Rotas-Client');
  headers.set('Vary', 'Origin');

  // Strict allowlist: never reflect arbitrary Origins with Access-Control-Allow-Credentials
  if (origin && isAllowedOrigin(origin, request.url)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Credentials', 'true');
  }
  return headers;
}

function withCors(response: Response, request: Request): Response {
  const cors = buildCorsHeaders(request);
  const headers = new Headers(response.headers);
  cors.forEach((value, key) => headers.set(key, value));
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const isApiRoute = url.pathname.startsWith('/api/');

    if (isApiRoute && request.method === 'OPTIONS') {
      const origin = request.headers.get('Origin');
      if (origin && !isAllowedOrigin(origin, request.url)) {
        return new Response('Forbidden', { status: 403 });
      }
      return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
    }

    if (url.pathname === '/api/health') {
      return withCors(Response.json({ status: 'ok', runtime: 'cloudflare-workers' }), request);
    }

    const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';

    if (url.pathname.startsWith('/api/auth/')) {
      if (
        request.method === 'POST' &&
        (url.pathname === '/api/auth/login' || url.pathname === '/api/auth/register')
      ) {
        const limited = await checkRateLimit(env.AUTH_RATE_LIMITER, `auth:${clientIp}`);
        if (limited) return withCors(limited, request);
      }
      return withCors(await handleAuthRequest(request, env.DB, url.pathname), request);
    }

    if (url.pathname === '/api/activities' || url.pathname === '/api/activities/batch') {
      return withCors(await handleActivitiesRequest(request, env.DB, ctx, url.pathname), request);
    }

    if (url.pathname === '/api/coverage' || url.pathname === '/api/coverage/recompute') {
      return withCors(await handleCoverageRequest(request, env.DB, url.pathname), request);
    }

    if (url.pathname === '/api/gamification') {
      return withCors(await handleGamificationRequest(request, env.DB), request);
    }

    if (url.pathname === '/api/plan') {
      const limited = await checkRateLimit(env.PLAN_RATE_LIMITER, `plan:${clientIp}`);
      if (limited) return withCors(limited, request);
      return withCors(await handlePlanRequest(request, env.DB, ctx), request);
    }

    if (url.pathname === '/api/live-track' || url.pathname.startsWith('/api/live-track/')) {
      return withCors(await handleLiveTrackRequest(request, env.DB, url.pathname), request);
    }

    if (url.pathname === '/api/webhooks/strava') {
      return handleStravaWebhookRequest(request, env, ctx);
    }

    if (url.pathname.startsWith('/api/strava/')) {
      return withCors(await handleStravaAuthRequest(request, env, url.pathname), request);
    }

    if (url.pathname === '/api/roads') {
      return withCors(await handleRoadsRequest(request, ctx), request);
    }

    if (url.pathname === '/api/neighborhoods') {
      return withCors(await handleNeighborhoodsRequest(request, ctx), request);
    }

    if (url.pathname === '/api/overpass') {
      const limited = await checkRateLimit(env.PLAN_RATE_LIMITER, `overpass:${clientIp}`);
      if (limited) return withCors(limited, request);
      return withCors(await handleOverpassRequest(request, ctx), request);
    }

    if (url.pathname.startsWith('/api/')) {
      return withCors(Response.json({ error: 'Not found' }, { status: 404 }), request);
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
