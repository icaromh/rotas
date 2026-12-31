const SESSION_COOKIE_NAME = 'rotas_session';
const SESSION_TTL_DAYS = 30;
const SESSION_CACHE_TTL_MS = 30_000;
const SESSION_CACHE_MAX_ENTRIES = 500;
const PBKDF2_ITERATIONS = 100_000;
const DUMMY_SALT_HEX = '0123456789abcdef0123456789abcdef';
const MAX_EMAIL_LEN = 254;
const MAX_PASSWORD_LEN = 256;

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

const sessionCache = new Map<string, { user: AuthUser; cacheExpiresAt: number }>();

export function clearSessionCacheForTests(): void {
  sessionCache.clear();
}

function setCachedSession(tokenHash: string, user: AuthUser, sessionExpiresAtMs: number): void {
  const cacheExpiresAt = Math.min(Date.now() + SESSION_CACHE_TTL_MS, sessionExpiresAtMs);
  if (cacheExpiresAt <= Date.now()) return;
  if (sessionCache.size >= SESSION_CACHE_MAX_ENTRIES) {
    const oldestKey = sessionCache.keys().next().value;
    if (oldestKey !== undefined) sessionCache.delete(oldestKey);
  }
  sessionCache.set(tokenHash, { user, cacheExpiresAt });
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function hashPassword(
  password: string,
  saltHex?: string,
): Promise<{ hash: string; salt: string }> {
  const salt = saltHex ? fromHex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return {
    hash: toHex(new Uint8Array(bits)),
    salt: toHex(salt),
  };
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return toHex(new Uint8Array(digest));
}

function parseCookies(header: string | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    cookies[k] = decodeURIComponent(v);
  }
  return cookies;
}

function buildSessionCookie(token: string, request: Request, maxAgeSeconds: number): string {
  const isHttps = new URL(request.url).protocol === 'https:';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

export function extractSessionToken(request: Request): string | null {
  const authHeader = request.headers.get('Authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookies = parseCookies(request.headers.get('Cookie'));
  return cookies[SESSION_COOKIE_NAME] || null;
}

export async function getAuthenticatedUser(
  request: Request,
  db: D1Database,
): Promise<AuthUser | null> {
  const token = extractSessionToken(request);
  if (!token) return null;

  const tokenHash = await sha256Hex(token);
  const cached = sessionCache.get(tokenHash);
  if (cached) {
    if (cached.cacheExpiresAt > Date.now()) {
      return cached.user;
    }
    sessionCache.delete(tokenHash);
  }

  const row = await db
    .prepare(
      `SELECT u.id, u.email, u.name, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .bind(tokenHash)
    .first<{ id: string; email: string; name: string; expires_at: string }>();

  if (!row) return null;
  const expiresAtMs = new Date(row.expires_at).getTime();
  if (expiresAtMs <= Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }

  const user: AuthUser = { id: row.id, email: row.email, name: row.name };
  setCachedSession(tokenHash, user, expiresAtMs);
  return user;
}

async function createSession(
  userId: string,
  db: D1Database,
): Promise<{ token: string; maxAgeSeconds: number }> {
  const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
  const token = toHex(tokenBytes);
  const tokenHash = await sha256Hex(token);
  const maxAgeSeconds = SESSION_TTL_DAYS * 24 * 60 * 60;
  const expiresAt = new Date(Date.now() + maxAgeSeconds * 1000).toISOString();

  await db
    .prepare('INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)')
    .bind(crypto.randomUUID(), userId, tokenHash, expiresAt)
    .run();

  return { token, maxAgeSeconds };
}

export async function handleAuthRequest(
  request: Request,
  db: D1Database,
  pathname: string,
): Promise<Response> {
  if (pathname === '/api/auth/me' && request.method === 'GET') {
    const user = await getAuthenticatedUser(request, db);
    return Response.json({ user });
  }

  if (pathname === '/api/auth/logout' && request.method === 'POST') {
    const token = extractSessionToken(request);
    if (token) {
      const tokenHash = await sha256Hex(token);
      sessionCache.delete(tokenHash);
      await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    }
    return Response.json(
      { ok: true },
      { headers: { 'Set-Cookie': buildSessionCookie('', request, 0) } },
    );
  }

  if (pathname === '/api/auth/register' && request.method === 'POST') {
    let body: { email?: string; password?: string; name?: string };
    try {
      body = (await request.json()) as { email?: string; password?: string; name?: string };
    } catch {
      return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
    }

    const email = (body.email || '').trim().toLowerCase();
    const password = body.password || '';
    const name = (body.name || email.split('@')[0] || 'Athlete').trim();

    if (!email || email.length > MAX_EMAIL_LEN || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return Response.json({ error: 'Please enter a valid email address.' }, { status: 400 });
    }
    if (password.length < 8 || password.length > MAX_PASSWORD_LEN) {
      return Response.json(
        { error: 'Password must be between 8 and 256 characters.' },
        { status: 400 },
      );
    }

    const existing = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
    if (existing) {
      return Response.json(
        { error: 'An account with this email already exists.' },
        { status: 409 },
      );
    }

    const userId = crypto.randomUUID();
    const { hash, salt } = await hashPassword(password);

    await db
      .prepare('INSERT INTO users (id, email, name, password_hash, salt) VALUES (?, ?, ?, ?, ?)')
      .bind(userId, email, name, hash, salt)
      .run();

    const { token, maxAgeSeconds } = await createSession(userId, db);
    const isMobileClient = request.headers.get('X-Rotas-Client') === 'mobile';
    return Response.json(
      { user: { id: userId, email, name }, ...(isMobileClient ? { token } : {}) },
      {
        status: 201,
        headers: { 'Set-Cookie': buildSessionCookie(token, request, maxAgeSeconds) },
      },
    );
  }

  if (pathname === '/api/auth/login' && request.method === 'POST') {
    let body: { email?: string; password?: string };
    try {
      body = (await request.json()) as { email?: string; password?: string };
    } catch {
      return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
    }

    const email = (body.email || '').trim().toLowerCase();
    const password = body.password || '';

    if (!email || !password || email.length > MAX_EMAIL_LEN || password.length > MAX_PASSWORD_LEN) {
      return Response.json({ error: 'Email and password are required.' }, { status: 400 });
    }

    const userRow = await db
      .prepare('SELECT id, email, name, password_hash, salt FROM users WHERE email = ?')
      .bind(email)
      .first<{ id: string; email: string; name: string; password_hash: string; salt: string }>();

    if (!userRow) {
      // Run dummy PBKDF2 to equalize response timing and prevent email enumeration
      await hashPassword(password, DUMMY_SALT_HEX);
      return Response.json({ error: 'Invalid email or password.' }, { status: 401 });
    }

    const { hash } = await hashPassword(password, userRow.salt);
    if (!timingSafeEqual(hash, userRow.password_hash)) {
      return Response.json({ error: 'Invalid email or password.' }, { status: 401 });
    }

    const { token, maxAgeSeconds } = await createSession(userRow.id, db);
    const isMobileClient = request.headers.get('X-Rotas-Client') === 'mobile';
    return Response.json(
      {
        user: { id: userRow.id, email: userRow.email, name: userRow.name },
        ...(isMobileClient ? { token } : {}),
      },
      { headers: { 'Set-Cookie': buildSessionCookie(token, request, maxAgeSeconds) } },
    );
  }

  return Response.json({ error: 'Method or route not allowed.' }, { status: 405 });
}
