import { handleOverpassRequest, isAllowedOrigin } from './overpass';
import { handleNeighborhoodsRequest, handleRoadsRequest } from './overture';
import { handleAuthRequest } from './auth';
import { handleActivitiesRequest } from './activities';
import { handleCoverageRequest } from './coverage';
import { handlePlanRequest } from './planner';
import { handleLiveTrackRequest } from './liveTrack';

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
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

    if (url.pathname.startsWith('/api/auth/')) {
      return withCors(await handleAuthRequest(request, env.DB, url.pathname), request);
    }

    if (url.pathname === '/api/activities' || url.pathname === '/api/activities/batch') {
      return withCors(await handleActivitiesRequest(request, env.DB, ctx, url.pathname), request);
    }

    if (url.pathname === '/api/coverage' || url.pathname === '/api/coverage/recompute') {
      return withCors(await handleCoverageRequest(request, env.DB, url.pathname), request);
    }

    if (url.pathname === '/api/plan') {
      return withCors(await handlePlanRequest(request, env.DB, ctx), request);
    }

    if (url.pathname === '/api/live-track' || url.pathname.startsWith('/api/live-track/')) {
      return withCors(await handleLiveTrackRequest(request, env.DB, url.pathname), request);
    }

    if (url.pathname === '/api/roads') {
      return withCors(await handleRoadsRequest(request, ctx), request);
    }

    if (url.pathname === '/api/neighborhoods') {
      return withCors(await handleNeighborhoodsRequest(request, ctx), request);
    }

    if (url.pathname === '/api/overpass') {
      return withCors(await handleOverpassRequest(request, ctx), request);
    }

    if (url.pathname.startsWith('/api/')) {
      return withCors(Response.json({ error: 'Not found' }, { status: 404 }), request);
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
