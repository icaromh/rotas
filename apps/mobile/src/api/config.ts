export const API_BASE = (process.env.EXPO_PUBLIC_API_BASE_URL || 'https://www.rotas.cc').replace(
  /\/$/,
  '',
);

export const API_FALLBACK_BASE = (
  process.env.EXPO_PUBLIC_API_FALLBACK_BASE_URL || 'https://rotas.icaromh.com'
).replace(/\/$/, '');

const FALLBACK_STICKY_MS = 10 * 60 * 1000;
const DEFAULT_PRIMARY_TIMEOUT_MS = 4_500;

let fallbackUntilMs = 0;

/**
 * Returns the currently active API base URL (falls back to `API_FALLBACK_BASE`
 * for 10 minutes whenever `API_BASE` times out or is unreachable, e.g. during
 * regional ISP IP blocks).
 */
export function getActiveApiBase(): string {
  if (API_FALLBACK_BASE && API_FALLBACK_BASE !== API_BASE && Date.now() < fallbackUntilMs) {
    return API_FALLBACK_BASE;
  }
  return API_BASE;
}

/** Resets sticky fallback state (used by automated tests). */
export function resetApiFallbackState(): void {
  fallbackUntilMs = 0;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const externalSignal = init.signal;

  if (externalSignal?.aborted) {
    throw externalSignal.reason instanceof Error
      ? externalSignal.reason
      : Object.assign(new Error('Aborted'), { name: 'AbortError' });
  }

  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort);
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (timedOut && !externalSignal?.aborted) {
      throw new Error(`Primary API timed out after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Fetches an API path (e.g. `/api/strava/status`) with automatic failover from
 * `API_BASE` (`https://www.rotas.cc`) to `API_FALLBACK_BASE` (`https://rotas.icaromh.com`)
 * on connection timeout or network failure, preserving all headers (including `Authorization`).
 */
export async function fetchWithApiFallback(
  path: string,
  init: RequestInit = {},
  options?: { primaryTimeoutMs?: number },
): Promise<Response> {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const hasFallback = Boolean(API_FALLBACK_BASE && API_FALLBACK_BASE !== API_BASE);
  const primaryTimeoutMs = options?.primaryTimeoutMs ?? DEFAULT_PRIMARY_TIMEOUT_MS;

  if (!hasFallback) {
    return fetch(`${API_BASE}${normalizedPath}`, init);
  }

  const usingFallback = Date.now() < fallbackUntilMs;
  if (usingFallback) {
    try {
      return await fetch(`${API_FALLBACK_BASE}${normalizedPath}`, init);
    } catch (err) {
      if (init.signal?.aborted) throw err;
      // Fallback itself failed — try primary once before giving up
      fallbackUntilMs = 0;
      return fetch(`${API_BASE}${normalizedPath}`, init);
    }
  }

  try {
    return await fetchWithTimeout(`${API_BASE}${normalizedPath}`, init, primaryTimeoutMs);
  } catch (err) {
    if (init.signal?.aborted) throw err;
    fallbackUntilMs = Date.now() + FALLBACK_STICKY_MS;
    return fetch(`${API_FALLBACK_BASE}${normalizedPath}`, init);
  }
}
