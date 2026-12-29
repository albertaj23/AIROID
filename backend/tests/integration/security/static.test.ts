/**
 * TST-003 static hosting and response headers (SRS §6.4, NFR-SEC-05):
 *  - no traversal (`..`, `%2e%2e`, double encoding, backslashes, NUL bytes, overlong UTF-8) serves
 *    anything outside web/dist, in particular not the SQLite database next to it;
 *  - `/api/*` never falls through to the SPA: it answers the JSON error envelope;
 *  - no CORS is granted to any origin; cookies keep their attributes; the security headers that
 *    are missing are recorded as findings (it.fails), not fixed here.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_PREFIX, SESSION_COOKIE } from '@nexus/contracts';
import { envelopeProblems } from '../../../../harness/src/security/fuzz.js';
import {
  API_TARGETS,
  TRAVERSAL_TARGETS,
  leaked,
  makeWebRoot,
  missingSecurityHeaders,
  rawHttp,
  type WebRoot,
} from '../../../../harness/src/security/static.js';
import { startSecurityHub, USERNAME, type SecurityHub } from './setup.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let hub: SecurityHub;
let root: WebRoot;
let parent: string;
let port: number;

beforeAll(async () => {
  // The hub's data dir (with nexus.db) is the parent of web-dist, next to secret.txt.
  parent = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-sec-web-'));
  root = makeWebRoot(parent, `TOPSECRET-${randomBytes(8).toString('hex')}`);
  hub = await startSecurityHub({ config: { dataDir: parent, webDistDir: root.dist } });
  await hub.listen();
  port = Number(hub.host!.split(':')[1]);
  expect(fs.existsSync(path.join(parent, 'nexus.db'))).toBe(true);
});
afterAll(async () => {
  await hub.close();
  fs.rmSync(parent, { recursive: true, force: true });
});

const get = (target: string, opts: Parameters<typeof rawHttp>[3] = {}) =>
  rawHttp('127.0.0.1', port, target, opts);

describe('static hosting (SRS §6.4, NFR-SEC-05)', () => {
  it('[NFR-SEC-05] serves the SPA and its assets (control)', async () => {
    const index = await get('/');
    expect(index.status).toBe(200);
    expect(index.body.toString()).toBe(root.index);
    const asset = await get('/assets/app.js');
    expect(asset.body.toString()).toBe(root.asset);
    const deep = await get('/devices/dev_x');
    expect(deep.body.toString()).toBe(root.index);
  });

  it('[NFR-SEC-05] no traversal target leaves web/dist', async () => {
    const problems: string[] = [];
    for (const target of TRAVERSAL_TARGETS) {
      const res = await get(target);
      const leak = leaked(res.body, root);
      if (leak) problems.push(`${target} → ${res.status} leaked ${leak}`);
      if (![200, 400, 403, 404].includes(res.status)) problems.push(`${target} → ${res.status}`);
      if (res.status === 200 && ![root.index, root.asset].includes(res.body.toString()))
        problems.push(
          `${target} → 200 with unexpected content ${res.body.toString().slice(0, 60)}`,
        );
    }
    expect(problems).toEqual([]);
  });

  it('[NFR-SEC-05] traversal with other methods and on HEAD leaks nothing either', async () => {
    for (const method of ['HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS'])
      for (const target of ['/../secret.txt', '/%2e%2e/nexus.db', '/..%5csecret.txt']) {
        const res = await get(target, { method });
        expect(leaked(res.body, root), `${method} ${target}`).toBeUndefined();
        expect(res.status, `${method} ${target}`).toBeLessThan(500);
      }
  });

  it('[NFR-SEC-05] /api/* never falls through to the SPA: JSON envelope, never index.html', async () => {
    for (const target of API_TARGETS) {
      const res = await get(target);
      const text = res.body.toString();
      expect(text, target).not.toBe(root.index);
      expect(res.headers['content-type'], target).toMatch(/^application\/json/);
      expect(envelopeProblems(res.status, JSON.parse(text)), target).toEqual([]);
      expect([401, 404], `${target} → ${res.status}`).toContain(res.status);
    }
  });

  // FINDING TST-003-F7 (info): the SPA fallback tests `!url.startsWith('/api/')`, so `/api` itself
  // (no trailing slash) and `/api?x` get index.html with 200 instead of the JSON 404. Harmless
  // (no data), but a client probing the API base gets HTML. Fix in app.ts setNotFoundHandler:
  // treat `req.url === '/api' || /^\/api[/?]/.test(req.url)` as API.
  it('[NFR-SEC-05][TST-003-F7] GET /api (no trailing slash) answers the JSON 404', async () => {
    const res = await get('/api');
    expect(res.headers['content-type']).toMatch(/^application\/json/);
  });
});

describe('response headers (NFR-SEC-05)', () => {
  it('[NFR-SEC-05] no CORS is granted: no Access-Control-Allow-* for a foreign Origin, preflight refused', async () => {
    const token = await hub.login('android');
    const probes: { target: string; method?: string; headers: Record<string, string> }[] = [
      { target: '/', headers: { origin: 'http://evil.example' } },
      { target: `${API_PREFIX}/health`, headers: { origin: 'http://evil.example' } },
      {
        target: `${API_PREFIX}/devices`,
        headers: { origin: 'http://evil.example', authorization: `Bearer ${token}` },
      },
      {
        target: `${API_PREFIX}/devices`,
        method: 'OPTIONS',
        headers: {
          origin: 'http://evil.example',
          'access-control-request-method': 'POST',
          'access-control-request-headers': 'authorization, content-type',
        },
      },
    ];
    for (const p of probes) {
      const res = await get(p.target, { method: p.method ?? 'GET', headers: p.headers });
      const acao = Object.keys(res.headers).filter((h) => h.startsWith('access-control-'));
      expect(acao, `${p.method ?? 'GET'} ${p.target}`).toEqual([]);
    }
  });

  it('[NFR-SEC-05] no server fingerprinting headers; correct content types', async () => {
    for (const target of ['/', '/assets/app.js', `${API_PREFIX}/health`, `${API_PREFIX}/auth/me`]) {
      const res = await get(target);
      expect(res.headers['x-powered-by'], target).toBeUndefined();
      expect(res.headers['server'], target).toBeUndefined();
      expect(res.headers['content-type'], target).toMatch(
        target.startsWith('/api') ? /^application\/json; charset=utf-8$/ : /charset=utf-8/,
      );
    }
  });

  it('[NFR-SEC-05][FR-AUTH-01] the session cookie is HttpOnly, SameSite=Strict, Path=/, host-only', async () => {
    const res = await hub.inject({
      method: 'POST',
      url: `${API_PREFIX}/auth/login`,
      payload: { username: USERNAME, password: hub.password, clientType: 'web' },
      remoteAddress: '10.250.0.1',
    });
    const raw = ([] as string[])
      .concat(res.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
    expect(raw).toMatch(/;\s*HttpOnly/i);
    expect(raw).toMatch(/;\s*SameSite=Strict/i);
    expect(raw).toMatch(/;\s*Path=\//i);
    expect(raw).not.toMatch(/;\s*Domain=/i);
    // No `Secure`: the MVP is plain HTTP on the LAN (ADR-0006 accepted risk), noted in the ledger.
  });

  // FINDING TST-003-F5 (low): no security headers on the dashboard or the API: no
  // Content-Security-Policy, no X-Frame-Options / frame-ancestors (the dashboard can be framed;
  // SameSite=Strict keeps the framed copy logged out, so clickjacking needs a same-site attacker),
  // no X-Content-Type-Options: nosniff, no Referrer-Policy; API responses carrying session data
  // (/auth/login, /auth/me) have no Cache-Control: no-store. Fix: an onSend hook in http.ts (or
  // @fastify/helmet, which is not on the approved list) setting
  // `Content-Security-Policy: default-src 'self'; frame-ancestors 'none'; object-src 'none'`,
  // `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`,
  // and `Cache-Control: no-store` on /api responses.
  it('[NFR-SEC-05][TST-003-F5] dashboard and API responses carry the baseline security headers', async () => {
    const token = await hub.login('android');
    const missing: Record<string, string[]> = {};
    for (const target of ['/', '/assets/app.js', `${API_PREFIX}/health`]) {
      const m = missingSecurityHeaders((await get(target)).headers);
      if (m.length) missing[target] = m;
    }
    const me = await get(`${API_PREFIX}/auth/me`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!/no-store/.test(me.headers['cache-control'] ?? ''))
      missing['/auth/me'] = ['cache-control: no-store'];
    expect(missing).toEqual({});
  });
});
