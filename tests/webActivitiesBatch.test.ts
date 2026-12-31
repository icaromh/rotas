import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchCloudActivities } from '../src/api/auth';
import type { LocalActivity } from '../src/utils/activityParser';

function makeActivity(id: string): LocalActivity {
  return {
    id,
    name: `Activity ${id}`,
    sport: 'walk',
    importedAt: '2026-01-01T00:00:00.000Z',
    coordinates: [
      [-51.2, -30.0],
      [-51.21, -30.01],
    ],
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('fetchCloudActivities (batched web sync)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fetches manifest via /api/activities?ids_only=1 and chunks >40 IDs into /api/activities/batch calls of <=40', async () => {
    const ids = Array.from({ length: 95 }, (_, i) => `act-${i + 1}`);
    const batchChunkSizes: number[] = [];
    const requestedUrls: string[] = [];

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url === '/api/activities?ids_only=1') {
        expect(init?.credentials).toBe('include');
        return jsonResponse({ ids });
      }

      if (url === '/api/activities/batch') {
        expect(init?.method).toBe('POST');
        expect(init?.credentials).toBe('include');
        const payload = JSON.parse(String(init?.body)) as { ids: string[] };
        expect(payload.ids.length).toBeGreaterThan(0);
        expect(payload.ids.length).toBeLessThanOrEqual(40);
        batchChunkSizes.push(payload.ids.length);
        return jsonResponse({ activities: payload.ids.map(makeActivity) });
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const activities = await fetchCloudActivities();

    expect(requestedUrls[0]).toBe('/api/activities?ids_only=1');
    expect(requestedUrls).not.toContain('/api/activities');
    expect(batchChunkSizes).toEqual([40, 40, 15]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(activities).toHaveLength(95);
    expect(activities.map((a) => a.id)).toEqual(ids);
  });

  it('returns [] immediately without calling /api/activities/batch when ids is empty', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/activities?ids_only=1') {
        return jsonResponse({ ids: [] });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const activities = await fetchCloudActivities();

    expect(activities).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/activities?ids_only=1', {
      credentials: 'include',
    });
  });

  it('bounds parallel /api/activities/batch concurrency to at most 3 and preserves order', async () => {
    const ids = Array.from({ length: 200 }, (_, i) => `act-${i + 1}`);
    let inFlight = 0;
    let maxInFlight = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/activities?ids_only=1') {
        return jsonResponse({ ids });
      }
      if (url === '/api/activities/batch') {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        const payload = JSON.parse(String(init?.body)) as { ids: string[] };
        await new Promise((resolve) => setTimeout(resolve, 10));
        inFlight -= 1;
        return jsonResponse({ activities: payload.ids.map(makeActivity) });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const activities = await fetchCloudActivities();

    expect(maxInFlight).toBeLessThanOrEqual(3);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(activities).toHaveLength(200);
    expect(activities.map((a) => a.id)).toEqual(ids);
  });

  it('propagates parsed error messages on manifest or batch failure', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({ error: 'Session expired' }, 401),
    );
    await expect(fetchCloudActivities()).rejects.toThrow('Session expired');

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ ids: ['a1', 'a2'] }))
      .mockResolvedValueOnce(jsonResponse({ error: 'Batch failed' }, 503));
    await expect(fetchCloudActivities()).rejects.toThrow('Batch failed');
  });
});
