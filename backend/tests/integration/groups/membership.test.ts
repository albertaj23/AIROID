/**
 * ADR-0012 on the real composition root (SQLite in a temp dir, real auth, simulator):
 * adding and removing single members, their side effects, and concurrent drops.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  API_PREFIX,
  Device,
  ErrorResponse,
  EventPage,
  Group,
  GroupMembershipChange,
  LoginResponse,
} from '@nexus/contracts';
import type { DomainEvent } from '../../../src/core/bus.js';
import { FakeClock } from '../../../src/core/clock.js';
import { createNexusApp, type NexusApp } from '../../../src/server/app.js';
import { loadConfig } from '../../../src/server/config.js';

const env = { NEXUS_BOOTSTRAP_USER: 'admin', NEXUS_BOOTSTRAP_PASSWORD: 'correct-horse-battery' };
let hub: NexusApp;
let clock: FakeClock;
let auth: { authorization: string };
const events: DomainEvent[] = [];
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-membership-'));

const api = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
  hub.app.inject({
    method,
    url: `${API_PREFIX}${url}`,
    headers: auth,
    ...(payload ? { payload } : {}),
  });
const flush = async (rounds = 20) => {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setImmediate(r));
    clock.advance(5);
  }
};

beforeAll(async () => {
  clock = new FakeClock('2026-12-25T10:00:00.000Z');
  const config = {
    ...loadConfig({ NEXUS_DATA_DIR: dataDir }),
    webDistDir: path.join(dataDir, 'no-web'),
  };
  hub = await createNexusApp(config, { env, clock });
  hub.deps.bus.subscribe((e) => events.push(e));
  const login = await hub.app.inject({
    method: 'POST',
    url: `${API_PREFIX}/auth/login`,
    payload: { username: 'admin', password: 'correct-horse-battery', clientType: 'android' },
  });
  auth = { authorization: `Bearer ${LoginResponse.parse(login.json()).token}` };
});
afterAll(async () => {
  await hub.app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const light = async (name: string, groupIds: string[] = []) => {
  const res = await api('POST', '/devices', {
    name,
    type: 'light',
    connection: 'simulator',
    capabilities: [
      { name: 'power', type: 'boolean', writable: true },
      { name: 'brightness', type: 'number', writable: true, min: 0, max: 100 },
    ],
    adapterConfig: { profile: 'light', latencyMs: 0, tickMs: 0 },
    initialState: { power: false, brightness: 10 },
    groupIds,
  });
  expect(res.statusCode, res.body).toBe(201);
  return Device.parse(res.json());
};
const group = async (name: string, deviceIds: string[] = []) => {
  const res = await api('POST', '/groups', { name, deviceIds });
  expect(res.statusCode, res.body).toBe(201);
  return Group.parse(res.json());
};
const getGroup = async (id: string) =>
  (await api('GET', '/groups')).json().items.find((g: Group) => g.id === id) as Group;
const getDevice = async (id: string) =>
  Device.parse((await api('GET', `/devices/${id}?include=state`)).json());

const add = (groupId: string, deviceIds: string[]) =>
  api('POST', `/groups/${groupId}/members`, { deviceIds });
const remove = (groupId: string, deviceId: string) =>
  api('DELETE', `/groups/${groupId}/members/${deviceId}`);
const change = async (res: ReturnType<typeof api>) => {
  const r = await res;
  expect(r.statusCode, r.body).toBe(200);
  return GroupMembershipChange.parse(r.json());
};
const UNKNOWN_DEVICE = 'dev_00000000000000000000000ZZZ';
const UNKNOWN_GROUP = 'grp_00000000000000000000000ZZZ';
const groupEvents = () =>
  events.flatMap((e) => (e.type === 'group.changed' ? [e.groupId] : [])).sort();
const deviceEvents = () =>
  events.flatMap((e) => (e.type === 'device.changed' ? [e.device.id] : [])).sort();

describe('drag-and-drop membership (ADR-0012)', () => {
  it('[FR-DEV-07] adding moves a device from another group and leaves other members alone', async () => {
    const stays = await light('Stays');
    const mover = await light('Mover');
    const loose = await light('Loose');
    const from = await group('From', [mover.id]);
    const to = await group('To', [stays.id]);
    const rev = (await getDevice(mover.id)).rev;
    const stayRev = (await getDevice(stays.id)).rev;
    events.length = 0;

    const out = await change(add(to.id, [mover.id, loose.id]));
    const ids = [mover.id, loose.id].sort();
    expect(out.group.deviceIds).toEqual([stays.id, ...ids].sort());
    expect(out.moved).toEqual(
      ids.map((deviceId) => ({
        deviceId,
        ...(deviceId === mover.id ? { fromGroupId: from.id } : {}),
        toGroupId: to.id,
      })),
    );
    expect((await getGroup(from.id)).deviceIds).toEqual([]);
    expect((await getDevice(mover.id)).rev).toBe(rev + 1);
    expect((await getDevice(stays.id)).rev).toBe(stayRev);
    expect(deviceEvents()).toEqual(ids);
    expect(groupEvents()).toEqual([from.id, to.id].sort());
    await flush();
    const logged = EventPage.parse(
      (await api('GET', `/events?deviceId=${mover.id}&type=device.moved`)).json(),
    ).items;
    expect(logged[0]).toMatchObject({ payload: { fromGroupId: from.id, toGroupId: to.id } });
  });

  it('[FR-DEV-07] adding a current member is a no-op: nothing moved, bumped or published', async () => {
    const lamp = await light('Already here');
    const g = await group('Noop', [lamp.id]);
    const rev = (await getDevice(lamp.id)).rev;
    events.length = 0;
    const out = await change(add(g.id, [lamp.id]));
    expect(out.moved).toEqual([]);
    expect(out.group).toEqual(g);
    expect((await getDevice(lamp.id)).rev).toBe(rev);
    expect(groupEvents()).toEqual([]);
    expect(deviceEvents()).toEqual([]);
  });

  it('[FR-DEV-07] unknown device ids → 400 listing them, no change; unknown group → 404', async () => {
    const lamp = await light('Kept');
    const a = await group('Keep', [lamp.id]);
    const b = await group('Target');
    events.length = 0;
    const res = await add(b.id, [lamp.id, UNKNOWN_DEVICE]);
    expect(res.statusCode, res.body).toBe(400);
    const { error } = ErrorResponse.parse(res.json());
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.message).toContain(UNKNOWN_DEVICE);
    expect((await getGroup(a.id)).deviceIds).toEqual([lamp.id]);
    expect((await getGroup(b.id)).deviceIds).toEqual([]);
    expect(events).toEqual([]);
    const missing = await add(UNKNOWN_GROUP, [lamp.id]);
    expect(missing.statusCode).toBe(404);
    expect((await add(b.id, [])).statusCode).toBe(400);
  });

  it('[FR-DEV-07] removing ungroups the device and logs device.moved', async () => {
    const lamp = await light('Leaving');
    const other = await light('Remaining');
    const g = await group('Shrinking', [lamp.id, other.id]);
    const rev = (await getDevice(lamp.id)).rev;
    events.length = 0;
    const out = await change(remove(g.id, lamp.id));
    expect(out.group.deviceIds).toEqual([other.id]);
    expect(out.moved).toEqual([{ deviceId: lamp.id, fromGroupId: g.id }]);
    expect((await getDevice(lamp.id)).groupIds).toEqual([]);
    expect((await getDevice(lamp.id)).rev).toBe(rev + 1);
    expect(deviceEvents()).toEqual([lamp.id]);
    expect(groupEvents()).toEqual([g.id]);
    await flush();
    const logged = EventPage.parse(
      (await api('GET', `/events?deviceId=${lamp.id}&type=device.moved`)).json(),
    ).items;
    expect(logged[0]).toMatchObject({ payload: { fromGroupId: g.id } });
  });

  it('[FR-DEV-07] removing a non-member or from an unknown group → 404, no change', async () => {
    const lamp = await light('Elsewhere');
    const home = await group('Home', [lamp.id]);
    const g = await group('Not home');
    events.length = 0;
    for (const res of [
      await remove(g.id, lamp.id),
      await remove(home.id, UNKNOWN_DEVICE),
      await remove(UNKNOWN_GROUP, lamp.id),
    ]) {
      expect(res.statusCode, res.body).toBe(404);
      expect(ErrorResponse.parse(res.json()).error.code).toBe('NOT_FOUND');
    }
    expect((await getDevice(lamp.id)).groupIds).toEqual([home.id]);
    expect(events).toEqual([]);
  });

  it('[FR-DEV-07] concurrent adds into the same group keep both devices', async () => {
    const one = await light('First drop');
    const two = await light('Second drop');
    const g = await group('Shared');
    const [a, b] = await Promise.all([add(g.id, [one.id]), add(g.id, [two.id])]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect((await getGroup(g.id)).deviceIds).toEqual([one.id, two.id].sort());
  });
});
