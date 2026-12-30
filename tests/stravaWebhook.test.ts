import { describe, expect, it, vi } from 'vitest';
import { handleStravaWebhookRequest, mapStravaSport } from '../worker/strava';

describe('Strava webhook & sport mapping', () => {
  it('maps Strava sport types to bike / run / walk', () => {
    expect(mapStravaSport('Ride')).toBe('bike');
    expect(mapStravaSport('GravelRide')).toBe('bike');
    expect(mapStravaSport('Run')).toBe('run');
    expect(mapStravaSport('TrailRun')).toBe('run');
    expect(mapStravaSport('Walk')).toBe('walk');
    expect(mapStravaSport('Hike')).toBe('walk');
  });

  it('echoes hub.challenge on valid Strava GET verification handshake', async () => {
    const req = new Request(
      'https://www.rotas.cc/api/webhooks/strava?hub.mode=subscribe&hub.verify_token=secret123&hub.challenge=abc999',
      { method: 'GET' },
    );
    const res = await handleStravaWebhookRequest(
      req,
      { DB: {} as any, STRAVA_WEBHOOK_VERIFY_TOKEN: 'secret123' },
      { waitUntil: vi.fn() } as any,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ 'hub.challenge': 'abc999' });
  });

  it('rejects invalid verify_token with 403', async () => {
    const req = new Request(
      'https://www.rotas.cc/api/webhooks/strava?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc999',
      { method: 'GET' },
    );
    const res = await handleStravaWebhookRequest(
      req,
      { DB: {} as any, STRAVA_WEBHOOK_VERIFY_TOKEN: 'secret123' },
      { waitUntil: vi.fn() } as any,
    );
    expect(res.status).toBe(403);
  });

  it('acknowledges POST events immediately (<2s SLA) and schedules ctx.waitUntil', async () => {
    const waitUntil = vi.fn();
    const req = new Request('https://www.rotas.cc/api/webhooks/strava', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aspect_type: 'create',
        event_time: 1700000000,
        object_id: 99999,
        object_type: 'activity',
        owner_id: 12345,
        subscription_id: 42,
      }),
    });
    const res = await handleStravaWebhookRequest(
      req,
      {
        DB: {
          prepare: () => ({
            bind: () => ({ first: async () => null }),
          }),
        } as any,
        STRAVA_WEBHOOK_SUBSCRIPTION_ID: '42',
      },
      { waitUntil } as any,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(waitUntil).toHaveBeenCalledTimes(1);
  });
});
