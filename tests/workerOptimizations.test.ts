import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearSessionCacheForTests, getAuthenticatedUser, handleAuthRequest } from '../worker/auth';
import { handleActivitiesRequest } from '../worker/activities';
import {
  POLYLINE5_PREFIX,
  decodePolyline,
  decodeStoredCoordinates,
  encodePolyline,
  encodeStoredCoordinates,
  wrapRawPolyline,
} from '../worker/polyline';

describe('worker/polyline compact D1 storage codec', () => {
  it('round-trips GeoJSON [lng, lat] coordinates within ~1.1 m precision', () => {
    const sample: [number, number][] = [
      [-9.13932, 38.72225],
      [-9.13845, 38.72312],
      [-9.13701, 38.72408],
      [-51.21766, -30.03465],
      [16.37382, 48.20817],
    ];
    const encoded = encodePolyline(sample);
    const decoded = decodePolyline(encoded);
    expect(decoded).toHaveLength(sample.length);
    for (let i = 0; i < sample.length; i++) {
      expect(decoded[i][0]).toBeCloseTo(sample[i][0], 4);
      expect(decoded[i][1]).toBeCloseTo(sample[i][1], 4);
    }
  });

  it('compresses realistic 200-point GPS tracks by at least 4x vs raw JSON', () => {
    const track: [number, number][] = [];
    for (let i = 0; i < 200; i++) {
      track.push([-9.14 + i * 0.00015, 38.72 + Math.sin(i * 0.1) * 0.0002]);
    }
    const rawJson = JSON.stringify(track);
    const compact = encodeStoredCoordinates(track);
    expect(compact.startsWith(POLYLINE5_PREFIX)).toBe(true);
    expect(rawJson.length / compact.length).toBeGreaterThan(4);
  });

  it('decodes both poly5: strings and legacy JSON arrays seamlessly', () => {
    const pts: [number, number][] = [
      [-9.14, 38.72],
      [-9.13, 38.73],
    ];
    const fromPoly = decodeStoredCoordinates(encodeStoredCoordinates(pts));
    const fromLegacy = decodeStoredCoordinates(JSON.stringify(pts));
    expect(fromPoly).toHaveLength(2);
    expect(fromLegacy).toEqual(pts);
    expect(fromPoly[0][0]).toBeCloseTo(-9.14, 4);
    expect(fromPoly[1][1]).toBeCloseTo(38.73, 4);
    expect(decodeStoredCoordinates('')).toEqual([]);
    expect(decodeStoredCoordinates('{not-valid-json')).toEqual([]);
  });

  it('wraps raw Strava summary_polyline with poly5: prefix', () => {
    const wrapped = wrapRawPolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    const pts = decodeStoredCoordinates(wrapped);
    expect(pts).toHaveLength(3);
    expect(pts[0][0]).toBeCloseTo(-120.2, 4);
    expect(pts[0][1]).toBeCloseTo(38.5, 4);
  });
});

describe('worker/auth in-isolate session cache', () => {
  afterEach(() => {
    clearSessionCacheForTests();
  });

  it('caches authenticated session lookups across burst requests and invalidates on logout', async () => {
    const futureExpiry = new Date(Date.now() + 60_000).toISOString();
    const firstMock = vi.fn().mockResolvedValue({
      id: 'user-1',
      email: 'test@rotas.cc',
      name: 'Tester',
      expires_at: futureExpiry,
    });
    const runMock = vi.fn().mockResolvedValue({ success: true });

    const db = {
      prepare: vi.fn().mockReturnValue({
        bind: vi.fn().mockReturnValue({
          first: firstMock,
          run: runMock,
        }),
      }),
    } as unknown as D1Database;

    const req1 = new Request('https://www.rotas.cc/api/activities', {
      headers: { Authorization: 'Bearer tok-cache-test' },
    });
    const req2 = new Request('https://www.rotas.cc/api/coverage', {
      headers: { Authorization: 'Bearer tok-cache-test' },
    });

    const u1 = await getAuthenticatedUser(req1, db);
    const u2 = await getAuthenticatedUser(req2, db);
    expect(u1?.id).toBe('user-1');
    expect(u2?.id).toBe('user-1');
    // Second request served from isolate cache without hitting D1 again
    expect(firstMock).toHaveBeenCalledTimes(1);

    // Logout must invalidate the cached session immediately
    const logoutReq = new Request('https://www.rotas.cc/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-cache-test' },
    });
    await handleAuthRequest(logoutReq, db, '/api/auth/logout');

    firstMock.mockResolvedValueOnce(null);
    const u3 = await getAuthenticatedUser(req1, db);
    expect(u3).toBeNull();
    expect(firstMock).toHaveBeenCalledTimes(2);
  });
});

describe('worker/activities D1 read/write optimizations', () => {
  afterEach(() => {
    clearSessionCacheForTests();
  });

  function makeMockDb(overrides?: {
    onAll?: (sql: string, params: unknown[]) => unknown[];
    onBatch?: (stmts: Array<{ sql: string; params: unknown[] }>) => void;
  }) {
    const futureExpiry = new Date(Date.now() + 60_000).toISOString();
    const queries: Array<{ sql: string; params: unknown[] }> = [];

    const db = {
      prepare: (sql: string) => ({
        bind: (...params: unknown[]) => {
          const entry = { sql, params };
          queries.push(entry);
          return {
            _entry: entry,
            first: async () => {
              if (sql.includes('FROM sessions')) {
                return {
                  id: 'user-opt',
                  email: 'opt@rotas.cc',
                  name: 'Opt',
                  expires_at: futureExpiry,
                };
              }
              return null;
            },
            all: async () => ({
              results: overrides?.onAll ? overrides.onAll(sql, params) : [],
            }),
            run: async () => ({ success: true }),
          };
        },
      }),
      batch: async (stmts: Array<{ _entry: { sql: string; params: unknown[] } }>) => {
        if (overrides?.onBatch) {
          overrides.onBatch(stmts.map((s) => s._entry));
        }
        return [];
      },
    } as unknown as D1Database;

    return { db, queries };
  }

  it('POST /api/activities encodes coordinates as poly5: and guards ON CONFLICT with WHERE', async () => {
    const capturedBatch: Array<{ sql: string; params: unknown[] }> = [];
    const { db } = makeMockDb({
      onBatch: (stmts) => capturedBatch.push(...stmts),
    });

    const req = new Request('https://www.rotas.cc/api/activities', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-opt-1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        activities: [
          {
            id: 'act-1',
            name: 'Morning Run',
            sport: 'run',
            startedAt: '2026-12-31T08:00:00Z',
            coordinates: [
              [-9.14, 38.72],
              [-9.135, 38.725],
            ],
          },
        ],
      }),
    });

    const res = await handleActivitiesRequest(req, db, undefined, '/api/activities');
    expect(res.status).toBe(200);
    expect(capturedBatch).toHaveLength(1);
    expect(capturedBatch[0].sql).toContain('WHERE activities.name != excluded.name');
    const storedCoords = capturedBatch[0].params[5] as string;
    expect(storedCoords.startsWith(POLYLINE5_PREFIX)).toBe(true);
    expect(decodeStoredCoordinates(storedCoords)).toHaveLength(2);
  });

  it('GET /api/activities?ids_only=1&since= queries created_at delta and returns serverTime', async () => {
    const { db, queries } = makeMockDb({
      onAll: () => [{ id: 'act-new-1' }],
    });

    const req = new Request(
      'https://www.rotas.cc/api/activities?ids_only=1&since=2026-12-30T12:00:00.000Z',
      {
        headers: { Authorization: 'Bearer tok-opt-2' },
      },
    );
    const res = await handleActivitiesRequest(req, db, undefined, '/api/activities');
    expect(res.status).toBe(200);
    const data = (await res.json()) as { ids: string[]; since: string; serverTime: string };
    expect(data.ids).toEqual(['act-new-1']);
    expect(data.since).toBe('2026-12-30T12:00:00.000Z');
    expect(typeof data.serverTime).toBe('string');

    const deltaQuery = queries.find((q) => q.sql.includes('created_at >= ?'));
    expect(deltaQuery).toBeDefined();
    expect(deltaQuery?.params).toEqual(['user-opt', '2026-12-30 12:00:00']);
  });

  it('POST /api/activities/batch transparently decodes mixed poly5: and legacy JSON rows', async () => {
    const polyRow = encodeStoredCoordinates([
      [-9.14, 38.72],
      [-9.13, 38.73],
    ]);
    const legacyRow = JSON.stringify([
      [16.37, 48.2],
      [16.38, 48.21],
    ]);

    const { db, queries } = makeMockDb({
      onAll: () => [
        {
          id: 'a2',
          name: 'Legacy Older',
          sport: 'bike',
          started_at: '2026-12-29T08:00:00Z',
          created_at: '2026-12-29 08:00:00',
          coordinates_json: legacyRow,
        },
        {
          id: 'a1',
          name: 'Poly Newer',
          sport: 'run',
          started_at: '2026-12-30T08:00:00Z',
          created_at: '2026-12-30 08:00:00',
          coordinates_json: polyRow,
        },
      ],
    });

    const req = new Request('https://www.rotas.cc/api/activities/batch', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-opt-3',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ids: ['a1', 'a2'] }),
    });
    const res = await handleActivitiesRequest(req, db, undefined, '/api/activities/batch');
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      activities: Array<{ id: string; coordinates: number[][] }>;
    };
    expect(data.activities).toHaveLength(2);
    // Sorted newest-first in JS without forcing a SQL ORDER BY full-user index scan
    expect(data.activities[0].id).toBe('a1');
    expect(data.activities[0].coordinates).toHaveLength(2);
    expect(data.activities[1].id).toBe('a2');
    expect(data.activities[1].coordinates).toEqual([
      [16.37, 48.2],
      [16.38, 48.21],
    ]);

    const batchQuery = queries.find((q) => q.sql.includes('id IN ('));
    expect(batchQuery).toBeDefined();
    expect(batchQuery?.sql).not.toMatch(/ORDER BY/i);
  });
});
