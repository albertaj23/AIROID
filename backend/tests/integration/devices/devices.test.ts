import { afterEach, describe, expect, it } from 'vitest';
import {
  Device,
  DeviceListResponse,
  ErrorResponse,
  type CreateDeviceRequest,
} from '@nexus/contracts';
import { FakeClock } from '../../../src/core/clock.js';
import { ulidIdGen } from '../../../src/core/ids.js';
import {
  DEVICES,
  GROUPS,
  MISSING_DEVICE,
  MISSING_GROUP,
  brightness,
  lightBody,
  power,
  sensorBody,
  setupRegistry,
} from './setup.js';

type Setup = Awaited<ReturnType<typeof setupRegistry>>;
let current: Setup | undefined;
const setup = async (...a: Parameters<typeof setupRegistry>) =>
  (current = await setupRegistry(...a));
afterEach(async () => {
  await current?.t.close();
  current = undefined;
});

const error = (res: { json(): unknown }) => ErrorResponse.parse(res.json()).error;
const types = (s: Setup) => s.t.events.map((e) => e.type);

describe('register a device (FR-DEV-01/02/03)', () => {
  it('[FR-DEV-01][FR-DEV-03] POST /devices returns 201 with the device, status unknown and a version-0 state', async () => {
    const s = await setup();
    const res = await s.post(DEVICES, lightBody());
    expect(res.statusCode).toBe(201);
    const d = Device.parse(res.json());
    expect(d).toMatchObject({
      name: 'Bedroom Light',
      type: 'light',
      connection: 'simulator',
      status: 'unknown',
      capabilities: [power, brightness],
      metadata: { room: 'bedroom' },
      adapterConfig: { profile: 'light' },
      groupIds: [],
      rev: 1,
      createdAt: '2026-12-23T10:00:00.000Z',
    });
    expect(d.state).toMatchObject({
      deviceId: d.id,
      version: 0,
      reported: { power: false, brightness: 0 },
      desired: {},
    });
  });

  it('[FR-DEV-03] optional fields default to empty', async () => {
    const s = await setup();
    const body = lightBody();
    delete (body as Partial<typeof body>).metadata;
    delete (body as Partial<typeof body>).adapterConfig;
    delete (body as Partial<typeof body>).initialState;
    const d = Device.parse((await s.post(DEVICES, body)).json());
    expect(d).toMatchObject({ metadata: {}, adapterConfig: {}, groupIds: [] });
    expect(d.state?.reported).toEqual({});
  });

  it('[FR-DEV-02] every device gets a unique prefixed id', async () => {
    const s = await setup();
    const made = await Promise.all(Array.from({ length: 25 }, () => s.createDevice()));
    const ids = made.map((d) => d.id as string);
    expect(new Set(ids).size).toBe(25);
    for (const id of ids) expect(id).toMatch(/^dev_[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('[FR-DEV-02] production ULID ids stay unique and ordered even within one millisecond', async () => {
    const clock = new FakeClock('2026-12-23T10:00:00.000Z');
    const s = await setup({ clock, ids: ulidIdGen(clock) });
    const ids: string[] = [];
    for (let i = 0; i < 20; i++) ids.push((await s.createDevice()).id);
    expect(new Set(ids).size).toBe(20);
    expect([...ids].sort()).toEqual(ids);
    const listed = DeviceListResponse.parse((await s.t.inject({ url: DEVICES })).json());
    expect(listed.items.map((d) => d.id)).toEqual(ids);
  });

  it('[NFR-SEC-03] invalid metadata is rejected with 400 VALIDATION_FAILED and nothing is stored', async () => {
    const s = await setup();
    const tooMany = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`k${i}`, i]));
    for (const metadata of [
      { room: { nested: true } },
      { room: ['a'] },
      { room: null },
      { '': 'empty key' },
      { ['k'.repeat(65)]: 'long key' },
      { note: 'x'.repeat(1025) },
      tooMany,
      'not-an-object',
    ]) {
      const res = await s.post(DEVICES, lightBody({ metadata }));
      expect(res.statusCode, JSON.stringify(metadata).slice(0, 60)).toBe(400);
      expect(error(res).code).toBe('VALIDATION_FAILED');
    }
    expect(s.t.deps.repos.devices.list()).toEqual([]);
    expect(s.t.events).toEqual([]);
  });

  it('[NFR-SEC-03] invalid names, types, capabilities and unknown keys → 400', async () => {
    const s = await setup();
    const bad: Record<string, unknown>[] = [
      { name: '' },
      { name: 'x'.repeat(65) },
      { type: 'toaster' },
      { connection: 'zigbee' },
      { capabilities: [] },
      { capabilities: [power, power] },
      { capabilities: [{ ...brightness, min: 10, max: 5 }] },
      { capabilities: [{ name: 'Bad-Name', type: 'boolean', writable: true }] },
      { id: 'dev_01JF8Z3W5Q9V2K7M4N6P8R0001' },
      { status: 'online' },
    ];
    for (const over of bad) {
      const res = await s.post(DEVICES, lightBody(over));
      expect(res.statusCode, JSON.stringify(over)).toBe(400);
      expect(error(res).code).toBe('VALIDATION_FAILED');
    }
    expect(s.t.deps.repos.devices.list()).toEqual([]);
  });

  it('[FR-CMD-02] initialState naming an unknown capability → 400 with the offending path', async () => {
    const s = await setup();
    const res = await s.post(DEVICES, lightBody({ initialState: { power: true, colour: 'red' } }));
    expect(res.statusCode).toBe(400);
    expect(error(res)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { issues: [{ path: 'body.initialState.colour' }] },
    });
    expect(s.t.deps.repos.devices.list()).toEqual([]);
  });

  it('[FR-CMD-02] initialState may set a read-only capability (it is reported state)', async () => {
    const s = await setup();
    const res = await s.post(DEVICES, sensorBody());
    expect(res.statusCode).toBe(201);
    expect(Device.parse(res.json()).state?.reported).toEqual({ temperature: 21.5 });
  });

  it('[FR-CMD-02] initialState values outside the capability → 422 VALUE_OUT_OF_RANGE', async () => {
    const s = await setup();
    for (const initialState of [
      { brightness: 101 },
      { brightness: 50.5 },
      { brightness: 'high' },
      { power: 1 },
    ]) {
      const res = await s.post(DEVICES, lightBody({ initialState }));
      expect(res.statusCode).toBe(422);
      expect(error(res)).toMatchObject({
        code: 'VALUE_OUT_OF_RANGE',
        details: { capability: Object.keys(initialState)[0] },
      });
    }
    const values = Array.from({ length: 32 }, (_, i) => `mode_${'x'.repeat(24)}_${i}`);
    const res = await s.post(DEVICES, {
      ...lightBody(),
      capabilities: [{ name: 'mode', type: 'enum', values, writable: true }],
      initialState: { mode: 'nope' },
    });
    expect(res.statusCode).toBe(422);
    expect(error(res).message.length).toBeLessThanOrEqual(512);
    expect(s.t.deps.repos.devices.list()).toEqual([]);
  });

  it('[FR-DEV-03] an adapter that is not available → 422 ADAPTER_UNAVAILABLE', async () => {
    const s = await setup();
    const res = await s.post(DEVICES, lightBody({ connection: 'mqtt' }));
    expect(res.statusCode).toBe(422);
    expect(error(res)).toMatchObject({
      code: 'ADAPTER_UNAVAILABLE',
      details: { connection: 'mqtt' },
    });
  });

  it('[FR-DEV-07] unknown group ids → 400 VALIDATION_FAILED listing them', async () => {
    const s = await setup();
    const res = await s.post(DEVICES, lightBody({ groupIds: [MISSING_GROUP] }));
    expect(res.statusCode).toBe(400);
    expect(error(res)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { groupIds: [MISSING_GROUP] },
    });
    expect(s.t.deps.repos.devices.list()).toEqual([]);
  });

  it('[FR-DEV-07] a device can be in only one group (ADR-0011): two group ids → 400', async () => {
    const s = await setup();
    const g1 = await s.createGroup('Bedroom');
    const g2 = await s.createGroup('Hall');
    const res = await s.post(DEVICES, lightBody({ groupIds: [g1.id, g2.id] }));
    expect(res.statusCode).toBe(400);
    expect(error(res).code).toBe('VALIDATION_FAILED');
    expect(s.t.deps.repos.devices.list()).toEqual([]);
  });

  it('[FR-LOG-01] registration publishes device.created, then group.changed for its groups', async () => {
    const s = await setup();
    const g = await s.createGroup('Bedroom');
    s.t.events.length = 0;
    const d = await s.createDevice({ groupIds: [g.id] });
    expect(types(s)).toEqual(['device.created', 'group.changed']);
    expect(s.t.events[0]).toMatchObject({
      type: 'device.created',
      device: { id: d.id, state: { version: 0 } },
      at: '2026-12-23T10:00:00.000Z',
    });
    expect(s.t.events[1]).toMatchObject({
      groupId: g.id,
      deleted: false,
      group: { deviceIds: [d.id] },
    });
  });

  it('[FR-DISC-05] register() is the same code path as POST /devices', async () => {
    const s = await setup();
    const d = s.devices.register(lightBody() as CreateDeviceRequest);
    expect(Device.parse(d).status).toBe('unknown');
    expect(types(s)).toEqual(['device.created']);
    expect(() =>
      s.devices.register(lightBody({ connection: 'http' }) as CreateDeviceRequest),
    ).toThrow(/not available/);
    expect(() =>
      s.devices.register(lightBody({ initialState: { nope: 1 } }) as CreateDeviceRequest),
    ).toThrow(/unknown capabilities/);
    const got = await s.t.inject({ url: `${DEVICES}/${d.id}` });
    expect(got.statusCode).toBe(200);
  });
});

describe('read devices (FR-UI-03/04, FR-RT-04)', () => {
  it('[FR-UI-04] GET /devices/:id always includes the state', async () => {
    const s = await setup();
    const d = await s.createDevice();
    s.t.deps.repos.states.apply(d.id, { reported: { brightness: 40 } }, '2026-12-23T10:00:05.000Z');
    const res = await s.t.inject({ url: `${DEVICES}/${d.id}` });
    expect(res.statusCode).toBe(200);
    expect(Device.parse(res.json()).state).toMatchObject({
      version: 1,
      reported: { brightness: 40, power: false },
    });
  });

  it('[FR-UI-04] unknown device → 404 NOT_FOUND; malformed id → 400', async () => {
    const s = await setup();
    const res = await s.t.inject({ url: `${DEVICES}/${MISSING_DEVICE}` });
    expect(res.statusCode).toBe(404);
    expect(error(res)).toMatchObject({ code: 'NOT_FOUND', details: { deviceId: MISSING_DEVICE } });
    expect((await s.t.inject({ url: `${DEVICES}/light-1` })).statusCode).toBe(400);
  });

  it('[FR-RT-04] list: registration order, state only with include=state, filters by type and group', async () => {
    const s = await setup();
    const g = await s.createGroup('Hall');
    const a = await s.createDevice({ name: 'A' });
    const b = (await s.post('/api/v1/devices', sensorBody({ groupIds: [g.id] }))).json();
    const c = await s.createDevice({ name: 'C', groupIds: [g.id] });
    const list = async (q = '') => {
      const res = await s.t.inject({ url: `${DEVICES}${q}` });
      expect(res.statusCode).toBe(200);
      return DeviceListResponse.parse(res.json()).items;
    };
    const plain = await list();
    expect(plain.map((d) => d.id)).toEqual([a.id, b.id, c.id]);
    expect(plain.every((d) => d.state === undefined)).toBe(true);
    const withState = await list('?include=state');
    expect(withState.map((d) => d.state?.deviceId)).toEqual([a.id, b.id, c.id]);
    expect((await list('?type=sensor')).map((d) => d.id)).toEqual([b.id]);
    expect((await list(`?groupId=${g.id}`)).map((d) => d.id)).toEqual([b.id, c.id]);
    expect((await list(`?groupId=${g.id}&type=light&include=state`)).map((d) => d.id)).toEqual([
      c.id,
    ]);
    expect(await list(`?groupId=${MISSING_GROUP}`)).toEqual([]);
    for (const q of ['?type=toaster', '?include=everything', '?groupId=nope', '?page=2'])
      expect((await s.t.inject({ url: `${DEVICES}${q}` })).statusCode, q).toBe(400);
  });
});

describe('update a device (FR-DEV-04)', () => {
  it('[FR-DEV-04] PATCH changes metadata, bumps rev and publishes device.changed', async () => {
    const s = await setup();
    const d = await s.createDevice();
    s.t.deps.clock.advance(1000);
    s.t.events.length = 0;
    const res = await s.t.inject({
      method: 'PATCH',
      url: `${DEVICES}/${d.id}`,
      payload: { name: 'Desk Lamp', type: 'plug', metadata: { room: 'study', floor: 2 } },
    });
    expect(res.statusCode).toBe(200);
    const u = Device.parse(res.json());
    expect(u).toMatchObject({
      id: d.id,
      name: 'Desk Lamp',
      type: 'plug',
      metadata: { room: 'study', floor: 2 },
      rev: 2,
      createdAt: d.createdAt,
      updatedAt: '2026-12-23T10:00:01.000Z',
      capabilities: d.capabilities,
      connection: 'simulator',
    });
    expect(u.state?.version).toBe(0);
    expect(types(s)).toEqual(['device.changed']);
    expect(s.t.events[0]).toMatchObject({ device: { id: d.id, rev: 2, name: 'Desk Lamp' } });
  });

  it('[FR-DEV-07] PATCH groupIds moves the device, announces both groups and logs device.moved', async () => {
    const s = await setup();
    const g1 = await s.createGroup('One');
    const g2 = await s.createGroup('Two');
    const d = await s.createDevice({ groupIds: [g1.id] });
    s.t.events.length = 0;
    const res = await s.t.inject({
      method: 'PATCH',
      url: `${DEVICES}/${d.id}`,
      payload: { groupIds: [g2.id] },
    });
    expect(res.json().groupIds).toEqual([g2.id]);
    expect(types(s)).toEqual(['device.changed', 'group.changed', 'group.changed', 'device.moved']);
    const byGroup = Object.fromEntries(
      s.t.events.slice(1, 3).map((e) => [(e as { groupId: string }).groupId, e]),
    );
    expect(byGroup[g1.id]).toMatchObject({ group: { deviceIds: [] } });
    expect(byGroup[g2.id]).toMatchObject({ group: { deviceIds: [d.id] } });
    expect(s.t.events[3]).toMatchObject({ deviceId: d.id, fromGroupId: g1.id, toGroupId: g2.id });
  });

  it('[FR-DEV-04] PATCH rejects unknown devices, unknown groups, fixed fields and empty bodies', async () => {
    const s = await setup();
    const d = await s.createDevice();
    const patch = (url: string, payload: object) => s.t.inject({ method: 'PATCH', url, payload });
    const missing = await patch(`${DEVICES}/${MISSING_DEVICE}`, { name: 'x' });
    expect(missing.statusCode).toBe(404);
    expect(error(missing).code).toBe('NOT_FOUND');
    const groups = await patch(`${DEVICES}/${d.id}`, { groupIds: [MISSING_GROUP] });
    expect(groups.statusCode).toBe(400);
    expect(error(groups).details).toEqual({ groupIds: [MISSING_GROUP] });
    for (const body of [{}, { capabilities: [power] }, { connection: 'mqtt' }, { metadata: [] }])
      expect((await patch(`${DEVICES}/${d.id}`, body)).statusCode, JSON.stringify(body)).toBe(400);
    expect(s.t.deps.repos.devices.get(d.id)?.rev).toBe(1);
    expect(types(s)).toEqual(['device.created']);
  });
});

describe('remove a device (FR-DEV-05)', () => {
  it('[FR-DEV-05] DELETE removes the device, its state and memberships, and publishes device.deleted', async () => {
    const s = await setup();
    const g = await s.createGroup('Hall');
    const d = await s.createDevice({ groupIds: [g.id] });
    const other = await s.createDevice({ name: 'Other', groupIds: [g.id] });
    s.t.events.length = 0;
    const res = await s.t.inject({ method: 'DELETE', url: `${DEVICES}/${d.id}` });
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');
    expect((await s.t.inject({ url: `${DEVICES}/${d.id}` })).statusCode).toBe(404);
    expect(s.t.deps.repos.states.get(d.id)).toBeUndefined();
    expect(s.t.deps.repos.groups.get(g.id)?.deviceIds).toEqual([other.id]);
    expect((await s.t.inject({ url: GROUPS })).json().items[0].deviceIds).toEqual([other.id]);
    expect(types(s)).toEqual(['device.deleted', 'group.changed']);
    expect(s.t.events[0]).toMatchObject({
      type: 'device.deleted',
      deviceId: d.id,
      device: { id: d.id, name: 'Bedroom Light', groupIds: [g.id] },
    });
    const again = await s.t.inject({ method: 'DELETE', url: `${DEVICES}/${d.id}` });
    expect(again.statusCode).toBe(404);
    expect(error(again).code).toBe('NOT_FOUND');
  });

  it('[FR-DEV-05] command history survives removing the device', async () => {
    const s = await setup();
    const d = await s.createDevice();
    s.t.deps.repos.commands.create({
      id: s.t.deps.ids.next('command'),
      deviceId: d.id,
      request: { type: 'set', capability: 'power', value: true },
      status: 'succeeded',
      createdAt: '2026-12-23T10:00:00.000Z',
    });
    await s.t.inject({ method: 'DELETE', url: `${DEVICES}/${d.id}` });
    expect(s.t.deps.repos.commands.listByDevice(d.id, { limit: 5 }).items).toHaveLength(1);
  });
});
