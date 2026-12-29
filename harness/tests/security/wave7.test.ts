/**
 * QA-003: what docs/security/WAVE7_THREAT_MODEL.md claims and no earlier test proved, on the
 * production hub with its default settings.
 */
import '../../src/net-guard.setup.js';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  API_PREFIX,
  Device,
  IssuedJoinCode,
  LoginResponse,
  MeResponse,
  NetworkMemberList,
} from '@nexus/contracts';
import { startHub, type HubProcess } from '../../src/server.js';
import { WsConnection } from '../../src/ws.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const HOME = 'net_00000000000000000000000001';
const password = () => randomBytes(12).toString('base64url');

let hub: HubProcess;
let owner: string;
const sockets: WsConnection[] = [];

async function call(token: string | undefined, method: string, url: string, body?: unknown) {
  const res = await fetch(`${hub.url}${API_PREFIX}${url}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, text, json: (): unknown => JSON.parse(text) };
}

const open = async (token: string, label: string) => {
  const socket = await WsConnection.open(hub.url, { authorization: `Bearer ${token}` }, label);
  sockets.push(socket);
  await socket.hello();
  await socket.subscribe('all');
  return socket;
};

beforeAll(async () => {
  const admin = { username: 'owner', password: password() };
  hub = await startHub({ bootstrap: admin });
  const res = await call(undefined, 'POST', '/auth/login', { ...admin, clientType: 'android' });
  owner = LoginResponse.parse(res.json()).token!;
});

afterAll(async () => {
  for (const s of sockets) s.close();
  await hub?.dispose();
});

describe('[NFR-SEC-01] Wave 7 on a hub with default settings', () => {
  it('[FR-AUTH-01] sign-up is open unless turned off, and the new account is in nothing', async () => {
    const res = await call(undefined, 'POST', '/auth/signup', {
      username: 'newcomer',
      password: password(),
      clientType: 'android',
    });
    expect(res.status).toBe(200);
    const token = LoginResponse.parse(res.json()).token!;
    const me = MeResponse.parse((await call(token, 'GET', '/auth/me')).json());
    expect(me.access).toMatchObject({ admin: false, networks: [], deviceGroupIds: [] });
    expect((await call(token, 'GET', '/devices')).json()).toEqual({ items: [] });
  });

  it('[NFR-SEC-01] N7, N8: a removed member gets nothing by subscribing or connecting again', async () => {
    const made = await call(owner, 'POST', '/devices', {
      name: 'Porch lamp',
      type: 'light',
      connection: 'simulator',
      capabilities: [{ name: 'power', type: 'boolean', writable: true }],
      adapterConfig: { tickMs: 0, latencyMs: 5 },
    });
    expect(made.status, made.text).toBe(201);
    const lamp = Device.parse(made.json());
    const code = IssuedJoinCode.parse(
      (await call(owner, 'POST', `/networks/${HOME}/join-code`, {})).json(),
    ).code;
    const signup = LoginResponse.parse(
      (
        await call(undefined, 'POST', '/auth/signup', {
          username: 'leaver',
          password: password(),
          clientType: 'android',
        })
      ).json(),
    );
    const token = signup.token!;
    expect((await call(token, 'POST', '/networks/join', { code })).status).toBe(200);
    const joined = NetworkMemberList.parse(
      (await call(owner, 'GET', `/networks/${HOME}/members`)).json(),
    ).items.find((m) => m.username === 'leaver')!;
    // N8: the member list shows when each person joined.
    expect(Math.abs(Date.now() - Date.parse(joined.joinedAt))).toBeLessThan(60_000);

    // F-2: on a new hub everyone in Home is granted every device group made there (D4).
    const room = await call(owner, 'POST', '/groups', { name: 'Porch', deviceIds: [lamp.id] });
    const roomId = (room.json() as { id: string }).id;
    const before = await open(token, 'member');
    expect((await call(token, 'GET', `/devices/${lamp.id}`)).status).toBe(200);

    expect(
      (await call(owner, 'DELETE', `/networks/${HOME}/members/${signup.user.id}`)).status,
    ).toBe(204);
    await before.waitFor((m) => m.type === 'access.changed', 'told', 2000);
    const from = before.received.length;
    await before.subscribe({ deviceIds: [lamp.id] });
    await before.subscribe('all');
    const again = await open(token, 'reconnected');
    const ran = await call(owner, 'POST', `/devices/${lamp.id}/commands`, {
      type: 'toggle',
      capability: 'power',
    });
    expect(ran.status, ran.text).toBe(200);
    await before.ping();
    await again.ping();
    for (const frames of [before.received.slice(from), again.received]) {
      const text = JSON.stringify(frames.map((m) => m.data));
      for (const secret of [lamp.id, roomId, 'Porch']) expect(text).not.toContain(secret);
    }
    // The resync a client runs after reconnecting.
    for (const url of ['/devices?include=state', '/groups', '/events?limit=200']) {
      const res = await call(token, 'GET', url);
      expect(res.status, url).toBe(200);
      expect(res.text, url).not.toContain(lamp.id);
    }
    expect((await call(token, 'GET', `/devices/${lamp.id}`)).status).toBe(404);
  });

  it('[NFR-SEC-06] N11: the four animation packages are pinned exactly and run no install script', () => {
    const web = JSON.parse(fs.readFileSync(path.join(ROOT, 'web', 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    const workspace = fs.readFileSync(path.join(ROOT, 'pnpm-workspace.yaml'), 'utf8');
    const lock = fs.readFileSync(path.join(ROOT, 'pnpm-lock.yaml'), 'utf8');
    for (const name of ['gsap', 'lenis', 'three', 'vanta']) {
      const version = web.dependencies[name]!;
      expect(version, name).toMatch(/^\d+\.\d+\.\d+$/);
      expect(lock, name).toContain(`\n  ${name}@${version}:\n    resolution: {integrity: sha512-`);
    }
    // pnpm runs a dependency's install script only when it is listed here.
    const allowed = /^allowBuilds:\n((?: {2}.*\n)+)/m.exec(workspace)![1]!;
    expect(allowed.trim()).toBe('esbuild: true');
    expect(workspace).not.toMatch(/dangerouslyAllowAllBuilds|onlyBuiltDependencies/);
  });
});
