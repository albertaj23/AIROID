/**
 * TST-003 black-box static hosting (SRS §6.4, NFR-SEC-05) against the production hub serving a
 * fake dashboard (NEXUS_WEB_DIST) whose parent directory holds the hub's SQLite database and a
 * secret file. Raw-socket requests, so `..`, `%2e`, `\` and NUL reach the hub unchanged.
 */
import '../../src/net-guard.setup.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_PREFIX } from '@nexus/contracts';
import { envelopeProblems } from '../../src/security/fuzz.js';
import { startSecurityHub, type SecurityHub } from '../../src/security/hub.js';
import {
  API_TARGETS,
  TRAVERSAL_TARGETS,
  leaked,
  missingSecurityHeaders,
  rawHttp,
} from '../../src/security/static.js';

let hub: SecurityHub;
beforeAll(async () => {
  hub = await startSecurityHub();
}, 240_000);
afterAll(async () => {
  expect(hub.hub.netViolations()).toEqual([]);
  await hub.dispose();
});

const get = (target: string, opts: Parameters<typeof rawHttp>[3] = {}) =>
  rawHttp('127.0.0.1', hub.port, target, opts);

describe('static hosting (production build)', () => {
  it('[NFR-SEC-05] control: the dashboard, its asset and deep links are served', async () => {
    expect((await get('/')).body.toString()).toBe(hub.web.index);
    expect((await get('/assets/app.js')).body.toString()).toBe(hub.web.asset);
    expect((await get('/devices/abc')).body.toString()).toBe(hub.web.index);
  });

  it('[NFR-SEC-05] no traversal reaches the secret file, the database or /etc/passwd', async () => {
    const problems: string[] = [];
    for (const method of ['GET', 'HEAD'])
      for (const target of TRAVERSAL_TARGETS) {
        const res = await get(target, { method });
        const leak = leaked(res.body, hub.web);
        if (leak) problems.push(`${method} ${target} leaked ${leak}`);
        if (![200, 400, 403, 404].includes(res.status))
          problems.push(`${method} ${target} → ${res.status}`);
        if (
          method === 'GET' &&
          res.status === 200 &&
          ![hub.web.index, hub.web.asset].includes(res.body.toString())
        )
          problems.push(`${target} → 200 ${res.body.toString().slice(0, 60)}`);
      }
    expect(problems).toEqual([]);
  });

  it('[NFR-SEC-05] /api/* answers the JSON envelope, never the SPA', async () => {
    for (const target of API_TARGETS) {
      const res = await get(target);
      expect(res.body.toString(), target).not.toBe(hub.web.index);
      expect(res.headers['content-type'], target).toMatch(/^application\/json/);
      expect(envelopeProblems(res.status, JSON.parse(res.body.toString())), target).toEqual([]);
    }
  });

  it('[NFR-SEC-05] no CORS grant to a foreign origin, no fingerprinting headers', async () => {
    for (const [target, method] of [
      ['/', 'GET'],
      [`${API_PREFIX}/health`, 'GET'],
      [`${API_PREFIX}/devices`, 'OPTIONS'],
    ] as const) {
      const res = await get(target, {
        method,
        headers: { origin: 'http://evil.example', 'access-control-request-method': 'POST' },
      });
      expect(
        Object.keys(res.headers).filter((h) => h.startsWith('access-control-')),
        target,
      ).toEqual([]);
      expect(res.headers['x-powered-by']).toBeUndefined();
      expect(res.headers['server']).toBeUndefined();
    }
  });

  // TST-003-F5, black-box: see backend/tests/integration/security/static.test.ts.
  it('[NFR-SEC-05][TST-003-F5] the production dashboard carries the baseline security headers', async () => {
    expect(missingSecurityHeaders((await get('/')).headers)).toEqual([]);
  });

  // TST-003-F7, black-box.
  it('[NFR-SEC-05][TST-003-F7] GET /api answers JSON, not the SPA', async () => {
    expect((await get('/api')).headers['content-type']).toMatch(/^application\/json/);
  });
});
