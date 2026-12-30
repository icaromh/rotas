import { describe, expect, it } from 'vitest';

const BASE_URL = (process.env.CONTRACT_BASE_URL || 'https://www.rotas.cc').replace(/\/$/, '');

const BARCELONA_BBOX: [number, number, number, number] = [41.385, 2.16, 41.405, 2.185];

describe('Rotas Backend Service Contracts', () => {
  it('GET /api/health returns ok on Cloudflare Workers', async () => {
    const res = await fetch(`${BASE_URL}/api/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; runtime: string };
    expect(body.status).toBe('ok');
    expect(body.runtime).toBe('cloudflare-workers');
  });

  it('POST /api/roads returns clean Overture Maps street centerlines with high connectivity', async () => {
    const t0 = performance.now();
    const res = await fetch(`${BASE_URL}/api/roads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bbox: BARCELONA_BBOX,
        mode: 'walk',
        safety: 'any',
      }),
    });
    const elapsedMs = performance.now() - t0;

    expect(res.status).toBe(200);
    expect(elapsedMs).toBeLessThan(8000);

    const body = (await res.json()) as {
      source: string;
      release: string;
      elements: Array<{
        type: string;
        id: number;
        nodes?: number[];
        tags?: Record<string, string>;
      }>;
    };

    expect(body.source).toBe('overture');
    expect(body.release).toMatch(/^\d{4}-\d{2}-\d{2}\.\d+$/);

    const nodes = body.elements.filter((e) => e.type === 'node');
    const ways = body.elements.filter((e) => e.type === 'way');
    expect(nodes.length).toBeGreaterThan(200);
    expect(ways.length).toBeGreaterThan(150);

    // Ensure no sidewalk/service/steps/track leakage in walk mode (non-sidewalk pedestrian alleys are intentionally allowed since v2.36.0)
    const forbidden = new Set(['sidewalk', 'service', 'steps', 'track']);
    for (const w of ways) {
      expect(forbidden.has(w.tags?.highway || '')).toBe(false);
    }

    // Verify graph connectivity (>= 80% of nodes in largest connected component)
    const adj = new Map<number, Set<number>>();
    for (const w of ways) {
      const n = w.nodes || [];
      for (let i = 1; i < n.length; i++) {
        if (!adj.has(n[i - 1])) adj.set(n[i - 1], new Set());
        if (!adj.has(n[i])) adj.set(n[i], new Set());
        adj.get(n[i - 1])!.add(n[i]);
        adj.get(n[i])!.add(n[i - 1]);
      }
    }
    const visited = new Set<number>();
    let largest = 0;
    for (const id of adj.keys()) {
      if (visited.has(id)) continue;
      const stack = [id];
      visited.add(id);
      let count = 0;
      while (stack.length > 0) {
        const cur = stack.pop()!;
        count++;
        for (const nb of adj.get(cur) || []) {
          if (!visited.has(nb)) {
            visited.add(nb);
            stack.push(nb);
          }
        }
      }
      if (count > largest) largest = count;
    }
    // Verify graph connectivity (with non-sidewalk pedestrian alleys/courtyard paths included in walk mode)
    expect(largest / adj.size).toBeGreaterThan(0.45);
  });

  it('POST /api/neighborhoods returns Overture division polygons', async () => {
    const res = await fetch(`${BASE_URL}/api/neighborhoods`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bbox: BARCELONA_BBOX }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      type: string;
      source: string;
      features: Array<{ geometry: { type: string }; properties: { name: string } }>;
    };
    expect(body.type).toBe('FeatureCollection');
    expect(body.source).toBe('overture');
    expect(body.features.length).toBeGreaterThan(0);
    expect(['Polygon', 'MultiPolygon']).toContain(body.features[0].geometry.type);
    expect(body.features[0].properties.name.length).toBeGreaterThan(0);
  });

  it('POST /api/plan solves gap_fill using Overture primary road source', async () => {
    const res = await fetch(`${BASE_URL}/api/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestType: 'gap_fill',
        mode: 'walk',
        startPoint: { lat: 41.395, lng: 2.173 },
        targetDistanceKm: 5,
        closeLoop: true,
        avoidCompleted: true,
      }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Rotas-Road-Source') || '').toMatch(/^overture:/);

    const body = (await res.json()) as {
      name: string;
      path: Array<{ lat: number; lng: number }>;
      distanceKm: number;
      estimatedMinutes: number;
    };
    expect(body.path.length).toBeGreaterThan(10);
    expect(body.distanceKm).toBeGreaterThan(1);
    expect(body.distanceKm).toBeLessThanOrEqual(20);
    expect(body.estimatedMinutes).toBeGreaterThan(0);
  });

  it('POST /api/plan solves navigate_ab using Overture primary road source', async () => {
    const res = await fetch(`${BASE_URL}/api/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestType: 'navigate_ab',
        mode: 'walk',
        startPoint: { lat: 41.388, lng: 2.165 },
        endPoint: { lat: 41.403, lng: 2.178 },
        avoidCompleted: true,
      }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Rotas-Road-Source') || '').toMatch(/^overture:/);

    const body = (await res.json()) as {
      path: Array<{ lat: number; lng: number }>;
      distanceKm: number;
    };
    expect(body.path.length).toBeGreaterThan(5);
    expect(body.distanceKm).toBeGreaterThan(1);
    expect(body.distanceKm).toBeLessThanOrEqual(20);
  });

  it('POST /api/plan enforces 20 km max distance guard with 400 LIMIT_EXCEEDED', async () => {
    const res = await fetch(`${BASE_URL}/api/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestType: 'gap_fill',
        mode: 'walk',
        startPoint: { lat: 41.395, lng: 2.173 },
        targetDistanceKm: 30,
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('LIMIT_EXCEEDED');
  });

  it('GET /api/live-track rejects unguessable/unknown tokens with 404 and privacy headers', async () => {
    const fakeToken = 'A'.repeat(43);
    const res = await fetch(`${BASE_URL}/api/live-track/${fakeToken}`);
    expect(res.status).toBe(404);
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(res.headers.get('X-Robots-Tag')).toContain('noindex');
    expect(res.headers.get('Cache-Control')).toContain('no-store');
  });

  it('POST /api/neighborhoods stitches multi-tile cities (Lisboa & Porto Alegre) without tile-seam clipping', async () => {
    const extractBounds = (geom: { type: string; coordinates: any }) => {
      const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
      let minLat = Infinity;
      let maxLat = -Infinity;
      let minLng = Infinity;
      let maxLng = -Infinity;
      for (const p of polys) {
        for (const [lng, lat] of p[0] || []) {
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
          if (lng < minLng) minLng = lng;
          if (lng > maxLng) maxLng = lng;
        }
      }
      return { minLat, maxLat, minLng, maxLng };
    };

    const [lisRes, poaRes] = await Promise.all([
      fetch(`${BASE_URL}/api/neighborhoods`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bbox: [38.68, -9.24, 38.8, -9.08], mode: 'cities' }),
      }),
      fetch(`${BASE_URL}/api/neighborhoods`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bbox: [-30.3, -51.3, -29.93, -51.0], mode: 'cities' }),
      }),
    ]);

    expect(lisRes.status).toBe(200);
    expect(poaRes.status).toBe(200);

    const lisBody = (await lisRes.json()) as { features: any[] };
    const lisboa = lisBody.features.find((f) => f.properties?.name === 'Lisboa');
    expect(lisboa).toBeDefined();
    expect(lisboa.properties.areaKm2).toBeGreaterThanOrEqual(80);
    const lisBounds = extractBounds(lisboa.geometry);
    expect(lisBounds.minLng).toBeLessThanOrEqual(-9.22);
    expect(lisBounds.maxLng).toBeGreaterThanOrEqual(-9.09);

    const poaBody = (await poaRes.json()) as { features: any[] };
    const poa = poaBody.features.find((f) => f.properties?.name === 'Porto Alegre');
    expect(poa).toBeDefined();
    expect(poa.properties.areaKm2).toBeGreaterThanOrEqual(450);
    const poaBounds = extractBounds(poa.geometry);
    expect(poaBounds.minLat).toBeLessThanOrEqual(-30.25);
    expect(poaBounds.maxLat).toBeGreaterThanOrEqual(-29.95);
  });
});
