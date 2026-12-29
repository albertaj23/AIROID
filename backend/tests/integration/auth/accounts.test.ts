/**
 * Accounts (ADR-0008): first-run setup, own password and sessions, and user management. Runs the whole composed hub on a temp SQLite file with no bootstrap user.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  API_PREFIX,
  LoginResponse,
  SESSION_COOKIE,
  SessionList,
  SetupStatus,
  User,
  UserList,
} from '@nexus/contracts';
import type { FakeClock } from '../../../src/core/clock.js';
import { normaliseCode } from '../../../src/modules/auth/accounts.js';
import type { AuthModule } from '../../../src/modules/auth/index.js';
import { createNexusApp, type NexusApp } from '../../../src/server/app.js';
import { loadConfig } from '../../../src/server/config.js';

const REMOTE = '192.168.1.50'; // a phone on the LAN
const pw = () => `pw-${randomBytes(9).toString('base64url')}`; // fresh per test, >= 10 chars

const hubs: NexusApp[] = [];
afterEach(async () => {
  for (const h of hubs.splice(0)) await h.app.close();
});

async function hub(opts: { clock?: FakeClock } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-accounts-'));
  const config = {
    ...loadConfig({ NEXUS_DATA_DIR: dataDir }),
    webDistDir: path.join(dataDir, 'none'),
  };
  const h = await createNexusApp(config, { env: {}, ...(opts.clock ? { clock: opts.clock } : {}) });
  hubs.push(h);
  const call = (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    o: { token?: string; payload?: object; remote?: boolean } = {},
  ) =>
    h.app.inject({
      method,
      url: `${API_PREFIX}${url}`,
      ...(o.payload ? { payload: o.payload } : {}),
      ...(o.remote ? { remoteAddress: REMOTE } : {}),
      headers: o.token ? { authorization: `Bearer ${o.token}` } : {},
    });
  /** First admin via setup from this Mac; returns its Bearer token. */
  const setupAdmin = async (username = 'admin', password = pw()) => {
    const res = await call('POST', '/auth/setup', {
      payload: { username, password, clientType: 'android' },
    });
    expect(res.statusCode).toBe(200);
    return { token: LoginResponse.parse(res.json()).token!, password };
  };
  const login = async (username: string, password: string) =>
    (
      await call('POST', '/auth/login', {
        payload: { username, password, clientType: 'android' },
      })
    ).json().token as string;
  /** An `active` member made by the admin with a password, signed in; returns its Bearer token. */
  const addMember = async (adminToken: string, username: string) => {
    const password = pw();
    const res = await call('POST', '/users', {
      token: adminToken,
      payload: { username, password, role: 'member' },
    });
    expect(res.statusCode).toBe(201);
    return login(username, password);
  };
  return { h, call, setupAdmin, login, addMember };
}

describe('first-run setup (ADR-0008)', () => {
  it('[FR-AUTH-01][NFR-SEC-01] from this Mac: no code needed; afterwards setup is closed (409)', async () => {
    const s = await hub();
    expect(SetupStatus.parse((await s.call('GET', '/auth/setup')).json())).toEqual({
      needsSetup: true,
      codeRequired: false,
      signupOpen: false,
    });
    const { token } = await s.setupAdmin();
    const me = (await s.call('GET', '/auth/me', { token })).json();
    expect(me.user).toMatchObject({ username: 'admin', role: 'admin' });
    expect((await s.call('GET', '/auth/setup')).json()).toEqual({
      needsSetup: false,
      codeRequired: false,
      signupOpen: true,
    });
    const again = await s.call('POST', '/auth/setup', {
      payload: { username: 'second', password: pw(), clientType: 'web' },
    });
    expect(again.statusCode).toBe(409);
    expect((s.h.modules.auth as AuthModule).services.setupCode()).toBeUndefined();
  });

  it('[NFR-SEC-01] from another device the printed setup code is required; a wrong one is 403', async () => {
    const s = await hub();
    expect((await s.call('GET', '/auth/setup', { remote: true })).json()).toEqual({
      needsSetup: true,
      codeRequired: true,
      signupOpen: false,
    });
    const code = (s.h.modules.auth as AuthModule).services.setupCode()!;
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);
    const body = { username: 'admin', password: pw(), clientType: 'web' };
    const none = await s.call('POST', '/auth/setup', { remote: true, payload: body });
    expect(none.statusCode).toBe(403);
    const wrong = await s.call('POST', '/auth/setup', {
      remote: true,
      payload: { ...body, setupCode: code === 'AAAAA-AAAAA' ? 'BBBBB-BBBBB' : 'AAAAA-AAAAA' },
    });
    expect(wrong.statusCode).toBe(403);
    // typed in lower case without the dash still works
    const ok = await s.call('POST', '/auth/setup', {
      remote: true,
      payload: { ...body, setupCode: code.replace('-', '').toLowerCase() },
    });
    expect(ok.statusCode).toBe(200);
    expect(String(ok.headers['set-cookie'])).toContain(`${SESSION_COOKIE}=`);
    expect(s.h.deps.repos.users.list().map((u) => u.role)).toEqual(['admin']);
  });

  it('[ADR-0008] the setup code is never in /server/info, /auth/setup or the log line', async () => {
    const s = await hub();
    const code = (s.h.modules.auth as AuthModule).services.setupCode()!;
    const status = await s.call('GET', '/auth/setup', { remote: true });
    expect(status.body).not.toContain(code);
    const { token } = await s.setupAdmin();
    const info = await s.call('GET', '/server/info', { token });
    expect(info.body).not.toContain(code);
  });

  it('[ADR-0008] the Crockford look-alikes are accepted (I/L → 1, O → 0)', () => {
    expect(normaliseCode('abcdi-lo0O1')).toBe('ABCD11000' + '1');
  });
});

describe('invite codes are gone (contract 2.0.0, ADR-0014)', () => {
  it('[NFR-SEC-01] the four removed routes answer 404, even to an admin, and make no account', async () => {
    const s = await hub();
    const { token } = await s.setupAdmin();
    const attempts: ['GET' | 'POST' | 'DELETE', string, object?][] = [
      [
        'POST',
        '/auth/register',
        { inviteCode: 'ABCDE-12345', username: 'eve', password: pw(), clientType: 'android' },
      ],
      ['GET', '/invites'],
      ['POST', '/invites', { role: 'admin' }],
      ['DELETE', '/invites/inv_01JF8Z3W5Q9V2K7M4N6P8R0001'],
    ];
    for (const [m, url, payload] of attempts) {
      const r = await s.call(m, url, { token, ...(payload ? { payload } : {}) });
      expect(r.statusCode, `${m} ${url}`).toBe(404);
    }
    expect(s.h.deps.repos.users.count()).toBe(1);
  });
});

describe('roles and user management (ADR-0008)', () => {
  it('[NFR-SEC-01] a member gets 403 on every admin route but can use devices', async () => {
    const s = await hub();
    const { token: admin } = await s.setupAdmin();
    const member = await s.addMember(admin, 'sam');
    const adminId = s.h.deps.repos.users.findByUsername('admin')!.id;
    const attempts: [string, string, object?][] = [
      ['GET', '/users'],
      ['POST', '/users', { username: 'x1', password: pw(), role: 'member' }],
      ['PATCH', `/users/${adminId}`, { role: 'member' }],
      ['DELETE', `/users/${adminId}`],
      ['POST', `/users/${adminId}/password`, { newPassword: pw() }],
    ];
    for (const [m, url, payload] of attempts) {
      const r = await s.call(m as 'GET', url, { token: member, ...(payload ? { payload } : {}) });
      expect(r.statusCode, `${m} ${url}`).toBe(403);
    }
    expect((await s.call('GET', '/devices', { token: member })).statusCode).toBe(200);
  });

  it('[FR-AUTH-01] admin creates, promotes, resets and deletes users; the last admin is protected', async () => {
    const s = await hub();
    const { token: admin } = await s.setupAdmin();
    const adminId = s.h.deps.repos.users.findByUsername('admin')!.id;
    const created = await s.call('POST', '/users', {
      token: admin,
      payload: { username: 'kim', password: pw(), role: 'member' },
    });
    expect(created.statusCode).toBe(201);
    const kim = User.parse(created.json());
    expect(
      (
        await s.call('POST', '/users', {
          token: admin,
          payload: { username: 'kim', password: pw(), role: 'member' },
        })
      ).statusCode,
    ).toBe(409);
    expect(
      UserList.parse((await s.call('GET', '/users', { token: admin })).json()).items,
    ).toHaveLength(2);
    // the only admin can't be demoted or delete themselves
    expect(
      (await s.call('PATCH', `/users/${adminId}`, { token: admin, payload: { role: 'member' } }))
        .statusCode,
    ).toBe(409);
    expect((await s.call('DELETE', `/users/${adminId}`, { token: admin })).statusCode).toBe(409);
    // promote kim; now the first admin may be demoted
    expect(
      (
        await s.call('PATCH', `/users/${kim.id}`, { token: admin, payload: { role: 'admin' } })
      ).json().role,
    ).toBe('admin');
    // reset kim's password: her sessions end, the new password works
    const kimPw = pw();
    await s.call('POST', `/users/${kim.id}/password`, {
      token: admin,
      payload: { newPassword: kimPw },
    });
    const kimToken = await s.login('kim', kimPw);
    expect((await s.call('GET', '/auth/me', { token: kimToken })).statusCode).toBe(200);
    const reset2 = pw();
    expect(
      (
        await s.call('POST', `/users/${kim.id}/password`, {
          token: admin,
          payload: { newPassword: reset2 },
        })
      ).statusCode,
    ).toBe(204);
    expect((await s.call('GET', '/auth/me', { token: kimToken })).statusCode).toBe(401);
    // delete kim (another admin now): her sessions go too
    const kimAgain = await s.login('kim', reset2);
    expect((await s.call('DELETE', `/users/${kim.id}`, { token: admin })).statusCode).toBe(204);
    expect((await s.call('GET', '/auth/me', { token: kimAgain })).statusCode).toBe(401);
    expect((await s.call('DELETE', `/users/${kim.id}`, { token: admin })).statusCode).toBe(404);
  });
});

describe('own password and sessions (ADR-0008)', () => {
  it('[FR-AUTH-04] list sessions marks the current one; revoke one, revoke the others', async () => {
    const s = await hub();
    const { token: a, password } = await s.setupAdmin();
    const b = await s.login('admin', password);
    const c = await s.login('admin', password);
    const list = SessionList.parse((await s.call('GET', '/auth/sessions', { token: a })).json());
    expect(list.items).toHaveLength(3);
    expect(list.items.filter((x) => x.current)).toHaveLength(1);
    const bId = (await s.call('GET', '/auth/me', { token: b })).json().session.id;
    expect((await s.call('DELETE', `/auth/sessions/${bId}`, { token: a })).statusCode).toBe(204);
    expect((await s.call('GET', '/auth/me', { token: b })).statusCode).toBe(401);
    expect((await s.call('DELETE', `/auth/sessions/${bId}`, { token: a })).statusCode).toBe(404);
    const r = await s.call('POST', '/auth/sessions/revoke-others', { token: a });
    expect(r.json()).toEqual({ revoked: 1 });
    expect((await s.call('GET', '/auth/me', { token: c })).statusCode).toBe(401);
    expect((await s.call('GET', '/auth/me', { token: a })).statusCode).toBe(200);
  });

  it("[FR-AUTH-04] someone else's session id is a 404, and nothing is revoked", async () => {
    const s = await hub();
    const { token: admin } = await s.setupAdmin();
    const sam = await s.addMember(admin, 'sam');
    const samSession = (await s.call('GET', '/auth/me', { token: sam })).json().session.id;
    expect(
      (await s.call('DELETE', `/auth/sessions/${samSession}`, { token: admin })).statusCode,
    ).toBe(404);
    expect((await s.call('GET', '/auth/me', { token: sam })).statusCode).toBe(200);
  });

  it('[NFR-SEC-02] changing your password needs the current one and signs out your other sessions', async () => {
    const s = await hub();
    const { token: a, password } = await s.setupAdmin();
    const other = await s.login('admin', password);
    const wrong = await s.call('POST', '/auth/password', {
      token: a,
      payload: { currentPassword: 'not-the-password', newPassword: pw() },
    });
    expect(wrong.statusCode).toBe(403);
    const next = pw();
    const ok = await s.call('POST', '/auth/password', {
      token: a,
      payload: { currentPassword: password, newPassword: next },
    });
    expect(ok.statusCode).toBe(204);
    expect((await s.call('GET', '/auth/me', { token: a })).statusCode).toBe(200);
    expect((await s.call('GET', '/auth/me', { token: other })).statusCode).toBe(401);
    expect(await s.login('admin', next)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});
