import { describe, it, expect } from 'vitest';
import { extractSessionToken, hashPassword, sha256Hex } from '../worker/auth';
import { buildCorsHeaders } from '../worker/index';

describe('worker/auth crypto utilities', () => {
  it('hashPassword generates unique salts and verifies matching passwords', async () => {
    const first = await hashPassword('super-secret-123');
    const second = await hashPassword('super-secret-123');

    expect(first.salt).not.toBe(second.salt);
    expect(first.hash).not.toBe(second.hash);

    const verified = await hashPassword('super-secret-123', first.salt);
    expect(verified.hash).toBe(first.hash);

    const wrong = await hashPassword('wrong-password', first.salt);
    expect(wrong.hash).not.toBe(first.hash);
  });

  it('sha256Hex produces deterministic 64-char hex digests', async () => {
    const a = await sha256Hex('token-abc');
    const b = await sha256Hex('token-abc');
    const c = await sha256Hex('token-xyz');

    expect(a).toHaveLength(64);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('extractSessionToken prefers Authorization Bearer over Cookie', () => {
    const req = new Request('https://rotas.app/api/activities', {
      headers: {
        Authorization: 'Bearer mobile-tok-123',
        Cookie: 'rotas_session=web-tok-456',
      },
    });
    expect(extractSessionToken(req)).toBe('mobile-tok-123');

    const cookieReq = new Request('https://rotas.app/api/activities', {
      headers: { Cookie: 'rotas_session=web-tok-456' },
    });
    expect(extractSessionToken(cookieReq)).toBe('web-tok-456');
  });

  it('buildCorsHeaders exposes Authorization and X-Rotas-Client for mobile clients', () => {
    const req = new Request('https://rotas.app/api/activities', {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:8081' },
    });
    const headers = buildCorsHeaders(req);
    expect(headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:8081');
    expect(headers.get('Access-Control-Allow-Credentials')).toBe('true');
    expect(headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
    expect(headers.get('Access-Control-Allow-Headers')).toContain('X-Rotas-Client');
  });

  it('buildCorsHeaders rejects untrusted origins and never reflects credentials for them', () => {
    const req = new Request('https://www.rotas.cc/api/activities', {
      method: 'GET',
      headers: { Origin: 'https://evil.example.com' },
    });
    const headers = buildCorsHeaders(req);
    expect(headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(headers.get('Access-Control-Allow-Credentials')).toBeNull();
  });
});
