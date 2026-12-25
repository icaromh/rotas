import { handleOverpassRequest } from './overpass';
import { handleNeighborhoodsRequest, handleRoadsRequest } from './overture';
import { handleAuthRequest } from './auth';
import { handleActivitiesRequest } from './activities';
import { handleCoverageRequest } from './coverage';

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return Response.json({ status: 'ok', runtime: 'cloudflare-workers' });
    }

    if (url.pathname.startsWith('/api/auth/')) {
      return handleAuthRequest(request, env.DB, url.pathname);
    }

    if (url.pathname === '/api/activities') {
      return handleActivitiesRequest(request, env.DB);
    }

    if (url.pathname === '/api/coverage') {
      return handleCoverageRequest(request, env.DB);
    }

    if (url.pathname === '/api/roads') {
      return handleRoadsRequest(request, ctx);
    }

    if (url.pathname === '/api/neighborhoods') {
      return handleNeighborhoodsRequest(request, ctx);
    }

    if (url.pathname === '/api/overpass' || url.pathname === '/proxy') {
      return handleOverpassRequest(request, ctx);
    }

    if (url.pathname.startsWith('/api/')) {
      return Response.json({ error: 'Not found' }, { status: 404 });
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
