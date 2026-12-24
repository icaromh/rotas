import { describe, it, expect } from 'vitest';
import { hashPassword, sha256Hex } from '../worker/auth';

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
});
