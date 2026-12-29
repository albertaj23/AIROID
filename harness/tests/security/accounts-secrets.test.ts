/**
 * ADR-0014 and ADR-0016 black-box: the SMTP password, the Google client secret, the join/reset link
 * tokens and the hub and join codes never reach the production hub's log or its API responses, also
 * while mail is failing. ADR-0019 adds verification and self-service reset links, email addresses
 * and the passwords sent while verifying, resetting and deleting an account.
 */
import '../../src/net-guard.setup.js';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  API_PREFIX,
  AccountLink,
  CreateNetworkResponse,
  IssuedHubCode,
  IssuedJoinCode,
  LoginResponse,
  User,
  UserList,
  WS_PATH,
} from '@nexus/contracts';
import { startSecurityHub, type SecurityHub } from '../../src/security/hub.js';
import { findSecrets, tokenSecrets, type Secret } from '../../src/security/secrets.js';

const smtpPass = `smtp-pass-${randomBytes(9).toString('hex')}`;
const clientSecret = `client-secret-${randomBytes(9).toString('hex')}`;
const env = {
  NEXUS_MAIL_TRANSPORT: 'smtp',
  NEXUS_SMTP_HOST: '127.0.0.1',
  NEXUS_SMTP_PORT: '1', // nothing listens: every send fails and is logged
  NEXUS_SMTP_USER: 'hub@example.com',
  NEXUS_SMTP_PASS: smtpPass,
  NEXUS_GOOGLE_CLIENT_ID: 'test-client.apps.example',
  NEXUS_GOOGLE_CLIENT_SECRET: clientSecret,
  // never Google itself: a test issuer that isn't there
  NEXUS_ENV: 'test',
  NEXUS_OIDC_TEST_ISSUER: 'http://127.0.0.1:1',
};
const secrets: Secret[] = [
  { label: 'SMTP password', value: smtpPass },
  { label: 'SMTP password (base64)', value: Buffer.from(smtpPass).toString('base64') },
  { label: 'Google client secret', value: clientSecret },
];

let hubs: SecurityHub[] = [];
let smtp: SecurityHub;
let manual: SecurityHub;
let mailed: SecurityHub;
beforeAll(async () => {
  smtp = await startSecurityHub(env);
  manual = await startSecurityHub({ ...env, NEXUS_MAIL_TRANSPORT: 'none' });
  mailed = await startSecurityHub({ ...env, NEXUS_MAIL_TRANSPORT: 'file' });
  hubs = [smtp, manual, mailed];
}, 240_000);
afterAll(async () => {
  const violations = hubs.flatMap((h) => h.hub.netViolations());
  for (const h of hubs) await h.dispose();
  expect(violations).toEqual([]);
});

async function call(
  hub: SecurityHub,
  method: string,
  path: string,
  token?: string,
  body?: unknown,
) {
  const res = await fetch(`${hub.url}${path}`, {
    method,
    redirect: 'manual',
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, text, seen: `${JSON.stringify([...res.headers])}\n${text}` };
}

describe('account secrets (NFR-SEC-02)', () => {
  it('[NFR-SEC-02] mail settings and the client secret are never logged or returned', async () => {
    const admin = await smtp.login('android');
    const responses: string[] = [];
    const api = async (method: string, path: string, body?: unknown, token = admin) => {
      const r = await call(smtp, method, `${API_PREFIX}${path}`, token, body);
      responses.push(r.seen);
      return r;
    };
    const created = await api('POST', '/users', {
      username: 'sam',
      email: 'sam@example.com',
      role: 'member',
    });
    expect(created.status).toBe(201);
    const id = User.parse(JSON.parse(created.text)).id;
    await api('POST', `/users/${id}/invitation`);
    await api('GET', '/users');
    await api('GET', '/account-events');
    await api('GET', '/server/info');
    await api('GET', '/auth/setup');
    await api('GET', '/auth/me');
    await api('GET', '/auth/google/start');
    await api('GET', '/auth/google/callback?code=x&state=y');
    await api('POST', '/auth/google/link', { currentPassword: smtp.password });
    await api('POST', '/auth/google/token', { idToken: 'a.b.c', clientType: 'web' });
    // the first retry (2 s) has happened by then
    await expect
      .poll(() => smtp.hub.logs().includes('mail not sent'), { timeout: 10_000 })
      .toBe(true);
    await smtp.flushLogs();
    const users = UserList.parse(JSON.parse((await api('GET', '/users')).text));
    expect(users.mail).toEqual({ transport: 'smtp' });
    expect(findSecrets('log', smtp.hub.logs(), secrets)).toEqual([]);
    expect(findSecrets('responses', responses.join('\n'), secrets)).toEqual([]);
  });

  it('[NFR-SEC-02] link tokens are not logged, even when a browser opens the link', async () => {
    const admin = await manual.login('android');
    const api = (method: string, path: string, body?: unknown) =>
      call(manual, method, `${API_PREFIX}${path}`, admin, body);
    const created = await api('POST', '/users', {
      username: 'sam',
      email: 'sam@example.com',
      role: 'member',
    });
    const user = User.parse(JSON.parse(created.text));
    const join = user.invitation!.link!;
    const joinToken = join.split('/').at(-1)!;
    // the browser asks the hub for the page, then posts the token
    await call(manual, 'GET', `/join/${joinToken}`);
    await api('POST', '/auth/join/info', { token: joinToken });
    const password = randomBytes(12).toString('base64url');
    await api('POST', '/auth/join', { token: joinToken, password, clientType: 'android' });
    const sent = await api('POST', `/users/${user.id}/password-reset`);
    const resetToken = AccountLink.parse(JSON.parse(sent.text)).link!.split('/').at(-1)!;
    await call(manual, 'GET', `/reset/${resetToken}`);
    await api('POST', '/auth/reset/info', { token: resetToken });
    await manual.flushLogs();
    expect(manual.hub.logs()).toContain('/join/[redacted]');
    expect(manual.hub.logs()).toContain('/reset/[redacted]');
    const used: Secret[] = [
      ...tokenSecrets('join token', joinToken),
      ...tokenSecrets('reset token', resetToken),
      { label: 'password', value: password },
    ];
    expect(findSecrets('log', manual.hub.logs(), used)).toEqual([]);
    const after = await api('GET', '/users');
    expect(findSecrets('listing', after.text, used)).toEqual([]);
  });

  it('[NFR-SEC-02] hub and join codes appear once, then nowhere: log, responses or socket', async () => {
    const owner = await manual.login('android');
    const password = randomBytes(12).toString('base64url');
    const later: string[] = [];
    const api = async (token: string | undefined, method: string, path: string, body?: unknown) =>
      call(manual, method, `${API_PREFIX}${path}`, token, body);
    const seen = async (token: string, method: string, path: string, body?: unknown) => {
      const r = await api(token, method, path, body);
      later.push(r.seen);
      return r;
    };

    const socket = new WebSocket(`${manual.url.replace('http', 'ws')}${WS_PATH}`, {
      headers: { authorization: `Bearer ${owner}` },
    });
    const frames: string[] = [];
    socket.on('message', (d) => frames.push(String(d)));
    await new Promise((resolve, reject) => {
      socket.once('message', resolve);
      socket.once('error', reject);
    });
    socket.send(JSON.stringify({ type: 'client:subscribe', data: { scope: 'all' } }));

    // the only responses that may carry a code
    const hubCode = IssuedHubCode.parse(
      JSON.parse((await api(owner, 'POST', '/hub/codes')).text),
    ).code;
    const signup = await api(undefined, 'POST', '/auth/signup', {
      username: 'guest',
      password,
      clientType: 'android',
    });
    const guest = LoginResponse.parse(JSON.parse(signup.text)).token!;
    const made = CreateNetworkResponse.parse(
      JSON.parse((await api(guest, 'POST', '/networks', { name: 'Flat', hubCode })).text),
    );
    const net = made.network.id;
    const firstCode = made.joinCode!.code;
    const joinCode = IssuedJoinCode.parse(
      JSON.parse((await api(guest, 'POST', `/networks/${net}/join-code`, {})).text),
    ).code;

    const typed = joinCode.toLowerCase().replace('-', '');
    await seen(owner, 'POST', '/networks/join/preview', { code: typed });
    await seen(owner, 'POST', '/networks/join', { code: joinCode });
    await seen(owner, 'POST', '/networks/join', { code: firstCode }); // replaced
    await seen(guest, 'POST', '/networks', { name: 'Again', hubCode }); // used up
    await seen(guest, 'POST', '/networks/join/preview', { code: joinCode, extra: joinCode });
    await seen(guest, 'GET', `/networks/${net}/join-code`);
    await seen(guest, 'GET', `/networks/${net}/members`);
    for (const path of ['/networks', '/hub/networks', '/hub/codes', '/account-events', '/events'])
      await seen(owner, 'GET', path);
    await seen(guest, 'DELETE', `/networks/${net}/join-code`);

    socket.close();
    await manual.flushLogs();
    const codes: Secret[] = [hubCode, firstCode, joinCode].flatMap((c, i) => [
      { label: `code ${i}`, value: c },
      { label: `code ${i} bare`, value: c.replace('-', '') },
      { label: `code ${i} typed`, value: c.replace('-', '').toLowerCase() },
    ]);
    codes.push({ label: 'password', value: password });
    expect(findSecrets('log', manual.hub.logs(), codes)).toEqual([]);
    expect(findSecrets('responses', later.join('\n'), codes)).toEqual([]);
    expect(findSecrets('socket', frames.join('\n'), codes)).toEqual([]);
    expect(frames.length).toBeGreaterThan(1);
  });

  it('[NFR-SEC-02] verify and reset tokens, addresses and passwords stay out of logs, events and errors', async () => {
    const email = `p-${randomBytes(6).toString('hex')}@example.com`;
    const password = randomBytes(12).toString('base64url');
    const next = randomBytes(12).toString('base64url');
    const wrong = randomBytes(12).toString('base64url');
    const outbox = path.join(mailed.dataDir, 'outbox');
    const seen = new Set<string>();
    /** The token of the next mail that carries a link of this kind. */
    const token = async (kind: 'verify' | 'reset') => {
      let found: string | undefined;
      await expect
        .poll(
          () => {
            for (const n of fs.existsSync(outbox) ? fs.readdirSync(outbox) : []) {
              if (seen.has(n)) continue;
              const raw = fs.readFileSync(path.join(outbox, n), 'utf8').replace(/=\r?\n/g, '');
              const m = new RegExp(`/${kind}/([A-Za-z0-9_-]{43})`).exec(raw);
              if (!m) continue;
              seen.add(n);
              found = m[1];
            }
            return found;
          },
          { timeout: 10_000 },
        )
        .toBeTruthy();
      return found!;
    };
    const errors: string[] = [];
    const api = async (
      method: string,
      route: string,
      status: number,
      body?: unknown,
      bearer?: string,
    ) => {
      const r = await call(mailed, method, `${API_PREFIX}${route}`, bearer, body);
      expect(r.status, `${method} ${route} ${r.text}`).toBe(status);
      if (status >= 400) errors.push(r.seen);
      return r;
    };

    const signup = await api('POST', '/auth/signup', 200, {
      username: 'pooja',
      password,
      email,
      clientType: 'android',
    });
    const me = LoginResponse.parse(JSON.parse(signup.text)).token!;
    const verifyToken = await token('verify');
    await call(mailed, 'GET', `/verify/${verifyToken}`);
    await api('POST', '/auth/email', 403, { email, currentPassword: wrong }, me);
    await api('POST', '/auth/email', 400, { email, currentPassword: password, extra: 1 }, me);
    await api('POST', '/auth/email/verify', 204, { token: verifyToken });
    await api('POST', '/auth/email/verify', 410, { token: verifyToken });
    await api('POST', '/auth/forgot', 202, { identifier: email });
    const resetToken = await token('reset');
    await call(mailed, 'GET', `/reset/${resetToken}`);
    await api('POST', '/auth/reset', 400, { token: resetToken, password: `pooja-${next}` });
    await api('POST', '/auth/reset', 204, { token: resetToken, password: next });
    await api('POST', '/auth/reset', 410, { token: resetToken, password: next });
    const again = await api('POST', '/auth/login', 200, {
      username: 'pooja',
      password: next,
      clientType: 'android',
    });
    const session = LoginResponse.parse(JSON.parse(again.text)).token!;
    await api('DELETE', '/auth/me', 403, { currentPassword: wrong }, session);
    await api('DELETE', '/auth/me', 204, { currentPassword: next }, session);
    const owner = await mailed.login('android');
    const events = await call(mailed, 'GET', `${API_PREFIX}/account-events`, owner);
    await mailed.flushLogs();
    expect(mailed.hub.logs()).toContain('/verify/[redacted]');
    const used: Secret[] = [
      ...tokenSecrets('verify token', verifyToken),
      ...tokenSecrets('reset token', resetToken),
      { label: 'password', value: password },
      { label: 'new password', value: next },
      { label: 'wrong password', value: wrong },
      { label: 'address', value: email },
    ];
    expect(findSecrets('log', mailed.hub.logs(), used)).toEqual([]);
    expect(findSecrets('events', events.text, used)).toEqual([]);
    expect(findSecrets('errors', errors.join('\n'), used)).toEqual([]);
  });
});
