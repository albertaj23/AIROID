/**
 * ADR-0011 on the real composition root (SQLite in a temp dir, real auth, simulator):
 * exclusive groups with move semantics, `device.moved` in the event log, group commands with
 * per-member results, and the events `groupId` filter.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  API_PREFIX,
  CommandRecord,
  Device,
  ErrorResponse,
  EventPage,
  Group,
  GroupCommandResponse,
  LoginResponse,
} from '@nexus/contracts';
import { FakeClock } from '../../../src/core/clock.js';
import { createNexusApp, type NexusApp } from '../../../src/server/app.js';
import { loadConfig } from '../../../src/server/config.js';

const env = { NEXUS_BOOTSTRAP_USER: 'admin', NEXUS_BOOTSTRAP_PASSWORD: 'correct-horse-battery' };
let hub: NexusApp;
let clock: FakeClock;
let auth: { authorization: string };
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-groups-'));

const api = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: object) =>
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
const sensor = async (name: string, groupIds: string[] = []) => {
  const res = await api('POST', '/devices', {
    name,
    type: 'sensor',
    connection: 'simulator',
    capabilities: [
      { name: 'temperature', type: 'number', min: -40, max: 85, writable: false, unit: '°C' },
    ],
    adapterConfig: { profile: 'sensor', latencyMs: 0, tickMs: 0 },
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

describe('exclusive groups (ADR-0011)', () => {
  it('[FR-DEV-07] PUT members moves a device out of its old group and logs device.moved', async () => {
    const kitchen = await group('Kitchen');
    const living = await group('Living room');
    const hall = await light('Hall light', [kitchen.id]);
    const res = await api('PUT', `/groups/${living.id}/members`, { deviceIds: [hall.id] });
    expect(res.statusCode, res.body).toBe(200);
    expect((await getGroup(kitchen.id)).deviceIds).toEqual([]);
    expect((await getGroup(living.id)).deviceIds).toEqual([hall.id]);
    expect((await getDevice(hall.id)).groupIds).toEqual([living.id]);
    await flush();
    const moved = EventPage.parse(
      (await api('GET', `/events?deviceId=${hall.id}&type=device.moved`)).json(),
    ).items;
    expect(moved[0]).toMatchObject({
      type: 'device.moved',
      payload: { fromGroupId: kitchen.id, toGroupId: living.id },
    });
  });

  it('[FR-DEV-07] creating a group with members moves them; PATCH groupIds moves too', async () => {
    const a = await group('A');
    const lamp = await light('Lamp', [a.id]);
    const b = await group('B', [lamp.id]);
    expect((await getGroup(a.id)).deviceIds).toEqual([]);
    expect((await getDevice(lamp.id)).groupIds).toEqual([b.id]);
    const back = await api('PATCH', `/devices/${lamp.id}`, { groupIds: [a.id] });
    expect(back.json().groupIds).toEqual([a.id]);
    expect((await getGroup(b.id)).deviceIds).toEqual([]);
    const both = await api('PATCH', `/devices/${lamp.id}`, { groupIds: [a.id, b.id] });
    expect(both.statusCode).toBe(400);
    expect((await getDevice(lamp.id)).groupIds).toEqual([a.id]);
  });

  it('[FR-LOG-04] GET /events?groupId= returns events of the group’s current members only', async () => {
    const g = await group('Porch');
    const inside = await light('Porch light', [g.id]);
    const outside = await light('Garage light');
    await flush();
    const items = EventPage.parse(
      (await api('GET', `/events?groupId=${g.id}&limit=200`)).json(),
    ).items;
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((e) => e.deviceId === inside.id)).toBe(true);
    expect(items.some((e) => e.deviceId === outside.id)).toBe(false);
    const none = await api('GET', `/events?groupId=grp_00000000000000000000000ZZZ`);
    expect(none.statusCode).toBe(200);
    expect(none.json().items).toEqual([]);
  });
});

describe('group commands (ADR-0011)', () => {
  it('[FR-DEV-07] [FR-CMD-01] one set per member; members without it are skipped; each gets its own result', async () => {
    const g = await group('Bedroom');
    const l1 = await light('Left lamp', [g.id]);
    const l2 = await light('Right lamp', [g.id]);
    const t = await sensor('Thermometer', [g.id]);
    await flush();
    const res = await api('POST', `/groups/${g.id}/commands`, {
      capability: 'power',
      value: true,
      idempotencyKey: 'bedroom_all_on_1',
    });
    expect(res.statusCode, res.body).toBe(202);
    const body = GroupCommandResponse.parse(res.json());
    expect(body.groupId).toBe(g.id);
    const byDevice = Object.fromEntries(body.items.map((i) => [i.deviceId, i]));
    expect(byDevice[l1.id]).toMatchObject({ outcome: 'submitted', command: { deviceId: l1.id } });
    expect(byDevice[l2.id]).toMatchObject({ outcome: 'submitted', command: { deviceId: l2.id } });
    expect(byDevice[t.id]).toEqual({ deviceId: t.id, outcome: 'skipped', reason: 'no_capability' });
    await flush();
    for (const id of [l1.id, l2.id]) {
      const st = await getDevice(id);
      expect(st.state?.reported.power).toBe(true);
      const cmd = CommandRecord.parse(
        (await api('GET', `/commands/${byDevice[id]!.command!.id}`)).json(),
      );
      expect(cmd.status).toBe('succeeded');
    }
    // Same key again: no member runs twice (keys are per device).
    const again = GroupCommandResponse.parse(
      (
        await api('POST', `/groups/${g.id}/commands`, {
          capability: 'power',
          value: true,
          idempotencyKey: 'bedroom_all_on_1',
        })
      ).json(),
    );
    expect(again.items.find((i) => i.deviceId === l1.id)?.command?.id).toBe(
      byDevice[l1.id]!.command!.id,
    );
  });

  it('[FR-CMD-04] a value a member rejects is reported on that member; nobody can → 422', async () => {
    const g = await group('Study');
    const lamp = await light('Desk lamp', [g.id]);
    const res = await api('POST', `/groups/${g.id}/commands`, {
      capability: 'brightness',
      value: 500,
    });
    expect(res.statusCode, res.body).toBe(202);
    const item = GroupCommandResponse.parse(res.json()).items[0]!;
    expect(item).toMatchObject({
      deviceId: lamp.id,
      outcome: 'submitted',
      command: { status: 'rejected' },
    });
    const none = await api('POST', `/groups/${g.id}/commands`, {
      capability: 'temperature',
      value: 20,
    });
    expect(none.statusCode).toBe(422);
    expect(ErrorResponse.parse(none.json()).error.code).toBe('CAPABILITY_UNSUPPORTED');
    const missing = await api('POST', `/groups/grp_00000000000000000000000ZZZ/commands`, {
      capability: 'power',
      value: true,
    });
    expect(missing.statusCode).toBe(404);
  });

  it('[FR-DEV-07] an empty group answers 202 with no items', async () => {
    const g = await group('Empty');
    const res = await api('POST', `/groups/${g.id}/commands`, {
      capability: 'power',
      value: false,
    });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ groupId: g.id, items: [] });
  });
});
