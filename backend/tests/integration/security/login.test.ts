/**
 * TST-003 login hardening (FR-AUTH-01, NFR-SEC-01/02/05, ADR-0003):
 *  - 10 attempts per minute per IP, then 429 RATE_LIMITED with the envelope and Retry-After; the
 *    budget is shared by every username and clientType, X-Forwarded-For cannot reset it, another
 *    IP is unaffected;
 *  - an unknown user and a wrong password get byte-identical answers (apart from requestId);
 *  - both take about as long, because argon2 verify runs in both cases.
 */
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_PREFIX } from '@nexus/contracts';
import { envelopeProblems } from '../../../../harness/src/security/fuzz.js';
import { freshIp, startSecurityHub, USERNAME, type SecurityHub } from './setup.js';

let hub: SecurityHub;
beforeAll(async () => {
  hub = await startSecurityHub();
});
afterAll(() => hub.close());

const LOGIN = `${API_PREFIX}/auth/login`;
const attempt = (ip: string, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  hub.inject({ method: 'POST', url: LOGIN, remoteAddress: ip, headers, payload: body });

const withoutRequestId = (raw: string) => {
  const o = JSON.parse(raw) as { error: Record<string, unknown> };
  delete o.error.requestId;
  return JSON.stringify(o);
};

describe('login rate limit (FR-AUTH-01, NFR-SEC-05)', () => {
  it('[NFR-SEC-05] the 11th attempt in a minute from one IP → 429 RATE_LIMITED envelope with Retry-After', async () => {
    const ip = freshIp();
    const statuses: number[] = [];
    // Mix successes, failures, usernames and client types: they share one budget.
    for (let i = 0; i < 10; i++) {
      const body =
        i % 3 === 0
          ? { username: USERNAME, password: hub.password, clientType: i % 2 ? 'web' : 'android' }
          : { username: `user${i}`, password: 'wrong-password', clientType: 'web' };
      statuses.push((await attempt(ip, body)).statusCode);
    }
    expect(statuses.filter((s) => s === 429)).toEqual([]);
    const blocked = await attempt(ip, {
      username: USERNAME,
      password: hub.password,
      clientType: 'android',
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.code).toBe('RATE_LIMITED'); // full envelope: TST-003-F9 below
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    // Even the right password is refused while limited, and no token is issued.
    expect(blocked.json().token).toBeUndefined();
    // X-Forwarded-For is not trusted (trustProxy off), so it cannot buy a fresh budget.
    for (const xff of ['1.2.3.4', '127.0.0.1', '10.99.0.1']) {
      const spoof = await attempt(
        ip,
        { username: USERNAME, password: 'x', clientType: 'web' },
        {
          'x-forwarded-for': xff,
          'x-real-ip': xff,
          forwarded: `for=${xff}`,
        },
      );
      expect(spoof.statusCode, xff).toBe(429);
    }
    // Invalid bodies count too: the limit runs before validation.
    expect((await attempt(ip, { nope: true })).statusCode).toBe(429);
    // Another client is unaffected.
    expect(
      (
        await attempt(freshIp(), {
          username: USERNAME,
          password: hub.password,
          clientType: 'android',
        })
      ).statusCode,
    ).toBe(200);
  });

  // FINDING TST-003-F9 (low): the 429 body is {"error":{"code":"RATE_LIMITED","requestId":…}}
  // with no `message`, which ErrorBody requires (min 1 char), so contract-validating clients (web
  // zod, Android DTOs) cannot parse the rate-limit answer. Cause: @fastify/rate-limit throws the
  // object built by errorResponseBuilder ({statusCode, error:{code,message}}), which has no
  // `.message`; http.ts's error handler then sends `message: err.message` (undefined). Fix: in
  // the 429 branch use `(err as {error?:{message?:string}}).error?.message ?? 'Too many requests'`,
  // or make errorResponseBuilder return an Error with that message.
  it('[NFR-SEC-05][TST-003-F9] the 429 answer is a valid ErrorResponse (has a message)', async () => {
    const ip = freshIp();
    for (let i = 0; i < 10; i++)
      await attempt(ip, { username: 'x', password: 'y', clientType: 'web' });
    const blocked = await attempt(ip, { username: 'x', password: 'y', clientType: 'web' });
    expect(blocked.statusCode).toBe(429);
    expect(envelopeProblems(429, blocked.json(), 'RATE_LIMITED')).toEqual([]);
  });

  it('[NFR-SEC-05] other routes are not limited by the login budget', async () => {
    const ip = freshIp();
    for (let i = 0; i < 11; i++)
      await attempt(ip, { username: 'x', password: 'y', clientType: 'web' });
    const health = await hub.inject({
      method: 'GET',
      url: `${API_PREFIX}/health`,
      remoteAddress: ip,
    });
    expect(health.statusCode).toBe(200);
  });
});

describe('login answers reveal nothing (FR-AUTH-01, NFR-SEC-01)', () => {
  it('[NFR-SEC-01] unknown user and wrong password: same status, code, message and headers', async () => {
    const unknown = await attempt(freshIp(), {
      username: 'no-such-user',
      password: hub.password,
      clientType: 'web',
    });
    const wrong = await attempt(freshIp(), {
      username: USERNAME,
      password: `${hub.password}!`,
      clientType: 'web',
    });
    const caseVariant = await attempt(freshIp(), {
      username: USERNAME.toUpperCase(),
      password: 'wrong',
      clientType: 'android',
    });
    for (const r of [unknown, wrong, caseVariant]) {
      expect(r.statusCode).toBe(401);
      expect(envelopeProblems(401, r.json(), 'UNAUTHENTICATED')).toEqual([]);
      expect(r.headers['set-cookie']).toBeUndefined();
    }
    expect(withoutRequestId(unknown.body)).toBe(withoutRequestId(wrong.body));
    expect(withoutRequestId(caseVariant.body)).toBe(withoutRequestId(wrong.body));
    expect(unknown.json().error.message).not.toMatch(/exist|found|unknown|no such/i);
    const keys = (h: Record<string, unknown>) =>
      Object.keys(h)
        .filter((k) => k !== 'date')
        .sort();
    expect(keys(unknown.headers)).toEqual(keys(wrong.headers));
  });

  it('[NFR-SEC-01] unknown user and wrong password take about the same time (argon2 always runs)', async () => {
    // Warm up both paths (JIT, the lazily built dummy hash, the thread pool).
    for (let i = 0; i < 2; i++) {
      await attempt(freshIp(), { username: 'warm-up', password: 'x', clientType: 'web' });
      await attempt(freshIp(), { username: USERNAME, password: 'x', clientType: 'web' });
    }
    const time = async (body: Record<string, unknown>) => {
      const t0 = performance.now();
      const res = await attempt(freshIp(), body);
      const dt = performance.now() - t0;
      expect(res.statusCode).toBe(401);
      return dt;
    };
    const unknown: number[] = [];
    const wrong: number[] = [];
    // Interleaved, so machine load affects both series alike.
    for (let i = 0; i < 16; i++) {
      unknown.push(await time({ username: `ghost-${i}`, password: `pw-${i}`, clientType: 'web' }));
      wrong.push(await time({ username: USERNAME, password: `pw-${i}`, clientType: 'web' }));
      // A success now and then (not timed), so the per-account delay never starts (BE-017).
      if (i % 4 === 3)
        await attempt(freshIp(), {
          username: USERNAME,
          password: hub.password,
          clientType: 'web',
        });
    }
    // A request that never reaches argon2 (validation failure) is the "no hash" baseline.
    const baseline: number[] = [];
    for (let i = 0; i < 12; i++) {
      const t0 = performance.now();
      await attempt(freshIp(), { username: '', password: 'x', clientType: 'web' });
      baseline.push(performance.now() - t0);
    }
    // The fastest sample of each series is the cost of the work itself; slower ones include
    // waiting for the CPU, which on a loaded machine (parallel test suites) dominates medians.
    const min = (xs: number[]) => Math.min(...xs);
    const mu = min(unknown);
    const mw = min(wrong);
    const mb = min(baseline);
    const report = `fastest: unknown ${mu.toFixed(1)} ms, wrong ${mw.toFixed(1)} ms, no-hash ${mb.toFixed(1)} ms`;
    if (process.env.NEXUS_FUZZ_STATS === '1') console.warn('login timing:', report);
    // Both pay for a hash: far above the no-hash baseline, and within 2x of each other.
    expect(mu, report).toBeGreaterThan(3 * mb);
    expect(mw, report).toBeGreaterThan(3 * mb);
    expect(mu / mw, report).toBeGreaterThan(0.5);
    expect(mu / mw, report).toBeLessThan(2);
  });
});
