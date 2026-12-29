import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '../../../src/core/repositories.js';
import {
  MIN_PASSWORD_LENGTH,
  generateToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from '../../../src/modules/auth/crypto.js';
import { passwordProblem } from '../../../src/modules/auth/passwords.js';
import { originMatchesHost } from '../../../src/modules/auth/origin.js';
import {
  SESSION_TTL_MS,
  TOUCH_INTERVAL_MS,
  expiresAtFrom,
  isSessionActive,
  needsTouch,
} from '../../../src/modules/auth/session.js';

const pw = () => randomBytes(12).toString('base64url');

describe('password hashing (NFR-SEC-02)', () => {
  it('[NFR-SEC-02] hashes with argon2id, salted, and never contains the password', async () => {
    const p = pw();
    const h1 = await hashPassword(p);
    const h2 = await hashPassword(p);
    expect(h1).toMatch(/^\$argon2id\$/);
    expect(h1).not.toContain(p);
    expect(h1).not.toBe(h2);
  });
  it('[FR-AUTH-01] verifies the right password and rejects a wrong one', async () => {
    const p = pw();
    const h = await hashPassword(p);
    expect(await verifyPassword(h, p)).toBe(true);
    expect(await verifyPassword(h, `${p}x`)).toBe(false);
  });
  it('a malformed stored hash verifies false instead of throwing', async () => {
    expect(await verifyPassword('not-a-hash', 'whatever')).toBe(false);
  });
  it('[NFR-SEC-02] enforces the password length policy', () => {
    expect(passwordProblem('x'.repeat(MIN_PASSWORD_LENGTH - 1))).toMatch(/at least 10/);
    expect(passwordProblem('kv7#qTz!mW'.slice(0, MIN_PASSWORD_LENGTH))).toBeNull();
    expect(passwordProblem('x'.repeat(257))).toMatch(/at most 256/);
  });
});

describe('session tokens (ADR-0003)', () => {
  it('[NFR-SEC-01] tokens are 32 random bytes as base64url', () => {
    const t = generateToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(t, 'base64url')).toHaveLength(32);
    expect(generateToken()).not.toBe(t);
  });
  it('[NFR-SEC-01] stores sha256 hex of the token, deterministic and not the token', () => {
    const t = generateToken();
    expect(hashToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(t)).toBe(hashToken(t));
    expect(hashToken(t)).not.toContain(t);
    expect(hashToken(t)).toBe(createHash('sha256').update(t).digest('hex'));
  });
});

describe('session expiry math (FR-AUTH-04)', () => {
  const now = new Date('2026-12-23T10:00:00.000Z');
  const session = (over: Partial<SessionRecord> = {}): SessionRecord => ({
    id: 'ses_1',
    userId: 'usr_1',
    tokenHash: 'h',
    clientType: 'web',
    createdAt: now.toISOString(),
    lastSeenAt: now.toISOString(),
    expiresAt: expiresAtFrom(now),
    ...over,
  });
  it('[FR-AUTH-04] expiry is 30 days after the given time', () => {
    expect(SESSION_TTL_MS).toBe(2_592_000_000);
    expect(expiresAtFrom(now)).toBe('2027-01-22T10:00:00.000Z');
  });
  it('[FR-AUTH-04] active until the expiry instant, never when revoked', () => {
    const s = session();
    expect(isSessionActive(s, now)).toBe(true);
    expect(isSessionActive(s, new Date(now.getTime() + SESSION_TTL_MS - 1))).toBe(true);
    expect(isSessionActive(s, new Date(now.getTime() + SESSION_TTL_MS))).toBe(false);
    expect(isSessionActive(session({ revokedAt: now.toISOString() }), now)).toBe(false);
  });
  it('touch is due once a minute has passed since the last refresh', () => {
    const s = session();
    expect(needsTouch(s, new Date(now.getTime() + TOUCH_INTERVAL_MS - 1))).toBe(false);
    expect(needsTouch(s, new Date(now.getTime() + TOUCH_INTERVAL_MS))).toBe(true);
  });
});

describe('Origin check (ADR-0003 CSRF defence)', () => {
  it.each([
    ['http://localhost:3000', 'localhost:3000', true],
    ['http://LOCALHOST:3000', 'localhost:3000', true],
    ['http://hub.local', 'hub.local:80', true],
    ['http://hub.local:80', 'hub.local', true],
    ['http://192.168.1.20:3000', '192.168.1.20:3000', true],
    ['http://evil.example', 'localhost:3000', false],
    ['http://localhost:5173', 'localhost:3000', false],
    ['https://localhost:3000', 'localhost', false],
    ['null', 'localhost:3000', false],
    ['not a url', 'localhost:3000', false],
    ['file:///etc/passwd', 'localhost', false],
  ])('[NFR-SEC-05] Origin %s vs Host %s → %s', (origin, host, ok) => {
    expect(originMatchesHost(origin, host, 'http')).toBe(ok);
  });
  it('a missing Host never matches', () => {
    expect(originMatchesHost('http://localhost', undefined, 'http')).toBe(false);
  });
});
