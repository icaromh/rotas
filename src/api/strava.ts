export interface StravaConnectionStatus {
  connected: boolean;
  athleteId?: number;
  connectedAt?: string;
}

export interface StravaBackfillResult {
  fetched: number;
  imported: number;
  hasMore: boolean;
  rateLimited?: boolean;
  error?: string;
}

export async function fetchStravaStatus(): Promise<StravaConnectionStatus> {
  try {
    const res = await fetch('/api/strava/status', { credentials: 'include' });
    if (!res.ok) return { connected: false };
    return (await res.json()) as StravaConnectionStatus;
  } catch {
    return { connected: false };
  }
}

export async function fetchStravaConnectUrl(): Promise<string | null> {
  const res = await fetch('/api/strava/connect?format=json', { credentials: 'include' });
  if (!res.ok) return null;
  const data = (await res.json()) as { url?: string };
  return data.url ?? null;
}

export async function disconnectStrava(): Promise<boolean> {
  const res = await fetch('/api/strava/disconnect', {
    method: 'POST',
    credentials: 'include',
  });
  return res.ok;
}

export async function runStravaBackfillPage(
  page: number,
  perPage = 100,
): Promise<StravaBackfillResult> {
  const res = await fetch('/api/strava/backfill', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ page, perPage }),
  });

  if (res.status === 429) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    return {
      fetched: 0,
      imported: 0,
      hasMore: false,
      rateLimited: true,
      error: data.error,
    };
  }

  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `Strava backfill failed (${res.status})`);
  }

  const data = (await res.json()) as Partial<StravaBackfillResult>;
  return {
    fetched: data.fetched ?? 0,
    imported: data.imported ?? 0,
    hasMore: Boolean(data.hasMore),
  };
}
