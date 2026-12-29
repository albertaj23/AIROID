/**
 * TST-003 black-box login checks on the production build (FR-AUTH-01, NFR-SEC-01/05, ADR-0003).
 * Every request comes from 127.0.0.1, so the whole file shares one 10-per-minute budget per hub:
 * the tests that need it start their own hub. Timing is measured in-process (many IPs needed).
 */
import '../../src/net-guard.setup.js';
import { afterEach, describe, expect, it } from 'vitest';
import { API_PREFIX } from '@nexus/contracts';
import { envelopeProblems } from '../../src/security/fuzz.js';
import { startSecurityHub, USERNAME, type SecurityHub } from '../../src/security/hub.js';

const hubs: SecurityHub[] = [];
afterEach(async () => {
  for (const h of hubs.splice(0)) {
    expect(h.hub.netViolations()).toEqual([]);
    await h.dispose();
  }
});
const boot = async () => {
  const h = await startSecurityHub();
  hubs.push(h);
  return h;
};

const login = async (hub: SecurityHub, body: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(`${hub.url}${API_PREFIX}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, json: (await res.json()) as LoginAnswer };
};
interface LoginAnswer {
  error?: { code?: string; message?: string; requestId?: string };
  token?: string;
}
const strip = (j: LoginAnswer) =>
  JSON.stringify({ ...j, error: { ...j.error, requestId: undefined } });

describe('login (production build)', () => {
  it('[NFR-SEC-01][NFR-SEC-05] generic 401s, then the 11th attempt from one client → 429 that X-Forwarded-For cannot dodge', async () => {
    const hub = await boot();
    const unknown = await login(hub, {
      username: 'ghost',
      password: hub.password,
      clientType: 'web',
    });
    const wrong = await login(hub, {
      username: USERNAME,
      password: `${hub.password}?`,
      clientType: 'web',
    });
    expect([unknown.status, wrong.status]).toEqual([401, 401]);
    expect(envelopeProblems(401, unknown.json, 'UNAUTHENTICATED')).toEqual([]);
    expect(strip(unknown.json)).toBe(strip(wrong.json));
    expect(unknown.headers.get('set-cookie')).toBeNull();
    for (let i = 0; i < 8; i++)
      await login(hub, { username: `u${i}`, password: 'p', clientType: 'android' });
    const blocked = await login(hub, {
      username: USERNAME,
      password: hub.password,
      clientType: 'android',
    });
    expect(blocked.status).toBe(429);
    expect(blocked.json.error?.code).toBe('RATE_LIMITED');
    expect(blocked.json.token).toBeUndefined();
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    const spoofed = await login(
      hub,
      { username: USERNAME, password: hub.password, clientType: 'android' },
      {
        'x-forwarded-for': '203.0.113.9',
        'x-real-ip': '203.0.113.9',
        forwarded: 'for=203.0.113.9',
      },
    );
    expect(spoofed.status).toBe(429);
  }, 240_000);

  // TST-003-F9, black-box: the 429 body has no `message` (see backend login.test.ts).
  it('[NFR-SEC-05][TST-003-F9] the production 429 is a valid ErrorResponse', async () => {
    const hub = await boot();
    for (let i = 0; i < 10; i++)
      await login(hub, { username: 'x', password: 'y', clientType: 'web' });
    const blocked = await login(hub, { username: 'x', password: 'y', clientType: 'web' });
    expect(blocked.status).toBe(429);
    expect(envelopeProblems(429, blocked.json, 'RATE_LIMITED')).toEqual([]);
  }, 240_000);
});
