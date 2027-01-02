import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  API_BASE,
  API_FALLBACK_BASE,
  fetchWithApiFallback,
  getActiveApiBase,
  resetApiFallbackState,
} from '../apps/mobile/src/api/config';

describe('fetchWithApiFallback', () => {
  beforeEach(() => {
    resetApiFallbackState();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetApiFallbackState();
  });

  it('uses primary API_BASE when healthy', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const res = await fetchWithApiFallback('/api/health');
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(`${API_BASE}/api/health`);
    expect(getActiveApiBase()).toBe(API_BASE);
  });

  it('fails over to API_FALLBACK_BASE on primary timeout and sticks for subsequent calls', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input);
      if (url.startsWith(API_BASE)) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
        });
      }
      return Promise.resolve(new Response(JSON.stringify({ configured: true }), { status: 200 }));
    });

    const res = await fetchWithApiFallback(
      '/api/strava/status',
      { headers: { Authorization: 'Bearer secret-token' } },
      { primaryTimeoutMs: 25 },
    );

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe(`${API_BASE}/api/strava/status`);
    expect(fetchMock.mock.calls[1][0]).toBe(`${API_FALLBACK_BASE}/api/strava/status`);
    expect((fetchMock.mock.calls[1][1]?.headers as Record<string, string>)?.Authorization).toBe(
      'Bearer secret-token',
    );
    expect(getActiveApiBase()).toBe(API_FALLBACK_BASE);

    // Subsequent call should go straight to fallback without waiting for primary timeout
    const res2 = await fetchWithApiFallback('/api/activities?ids_only=1');
    expect(res2.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][0]).toBe(`${API_FALLBACK_BASE}/api/activities?ids_only=1`);
  });

  it('fails over on immediate network error and does not swallow caller aborts', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));

    const res = await fetchWithApiFallback('/api/roads', { method: 'POST', body: '{}' });
    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[1][0]).toBe(`${API_FALLBACK_BASE}/api/roads`);

    // Caller-initiated abort must reject without failing over
    resetApiFallbackState();
    const ac = new AbortController();
    ac.abort();
    await expect(fetchWithApiFallback('/api/plan', { signal: ac.signal })).rejects.toThrow();
  });
});
