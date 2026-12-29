import { afterEach, describe, expect, it } from 'vitest';
import { Device, ErrorResponse, Group, GroupListResponse } from '@nexus/contracts';
import { DEVICES, GROUPS, MISSING_DEVICE, MISSING_GROUP, setupRegistry } from '../devices/setup.js';

type Setup = Awaited<ReturnType<typeof setupRegistry>>;
let current: Setup | undefined;
const setup = async () => (current = await setupRegistry());
afterEach(async () => {
  await current?.t.close();
  current = undefined;
});

const error = (res: { json(): unknown }) => ErrorResponse.parse(res.json()).error;

describe('groups CRUD (FR-DEV-07)', () => {
  it('[FR-DEV-07] create returns 201 and publishes group.changed', async () => {
    const s = await setup();
    const res = await s.post(GROUPS, { name: 'Bedroom', description: 'Upstairs' });
    expect(res.statusCode).toBe(201);
    const g = Group.parse(res.json());
    expect(g).toMatchObject({
      name: 'Bedroom',
      description: 'Upstairs',
      deviceIds: [],
      createdAt: '2026-12-23T10:00:00.000Z',
    });
    expect(g.id).toMatch(/^grp_/);
    expect(s.t.events).toEqual([
      { type: 'group.changed', groupId: g.id, group: g, deleted: false, at: g.createdAt },
    ]);
    const plain = Group.parse((await s.post(GROUPS, { name: 'Attic' })).json());
    expect('description' in plain).toBe(false);
  });

  it('[FR-DEV-07] list is ordered by name', async () => {
    const s = await setup();
    for (const n of ['Kitchen', 'Attic', 'Bedroom']) await s.createGroup(n);
    const res = await s.t.inject({ url: GROUPS });
    expect(res.statusCode).toBe(200);
    expect(GroupListResponse.parse(res.json()).items.map((g) => g.name)).toEqual([
      'Attic',
      'Bedroom',
      'Kitchen',
    ]);
  });

  it('[FR-DEV-07] duplicate names → 409 CONFLICT on create and rename', async () => {
    const s = await setup();
    await s.createGroup('Bedroom');
    const other = await s.createGroup('Attic');
    const dup = await s.post(GROUPS, { name: 'Bedroom' });
    expect(dup.statusCode).toBe(409);
    expect(error(dup).code).toBe('CONFLICT');
    const rename = await s.t.inject({
      method: 'PATCH',
      url: `${GROUPS}/${other.id}`,
      payload: { name: 'Bedroom' },
    });
    expect(rename.statusCode).toBe(409);
    expect(error(rename).code).toBe('CONFLICT');
  });

  it('[FR-DEV-07] PATCH renames and describes; unknown group → 404; empty body → 400', async () => {
    const s = await setup();
    const g = await s.createGroup('Attic');
    s.t.deps.clock.advance(2000);
    s.t.events.length = 0;
    const res = await s.t.inject({
      method: 'PATCH',
      url: `${GROUPS}/${g.id}`,
      payload: { name: 'Loft', description: 'Top floor' },
    });
    expect(res.statusCode).toBe(200);
    expect(Group.parse(res.json())).toMatchObject({
      name: 'Loft',
      description: 'Top floor',
      updatedAt: '2026-12-23T10:00:02.000Z',
    });
    expect(s.t.events).toMatchObject([{ type: 'group.changed', group: { name: 'Loft' } }]);
    const missing = await s.t.inject({
      method: 'PATCH',
      url: `${GROUPS}/${MISSING_GROUP}`,
      payload: { name: 'x' },
    });
    expect(missing.statusCode).toBe(404);
    expect(error(missing)).toMatchObject({
      code: 'NOT_FOUND',
      details: { groupId: MISSING_GROUP },
    });
    const empty = await s.t.inject({ method: 'PATCH', url: `${GROUPS}/${g.id}`, payload: {} });
    expect(empty.statusCode).toBe(400);
  });

  it('[FR-DEV-07] DELETE removes the group, keeps its devices, and publishes deleted: true', async () => {
    const s = await setup();
    const g = await s.createGroup('Hall');
    const d = await s.createDevice({ groupIds: [g.id] });
    s.t.events.length = 0;
    const res = await s.t.inject({ method: 'DELETE', url: `${GROUPS}/${g.id}` });
    expect(res.statusCode).toBe(204);
    expect(s.t.events).toMatchObject([
      { type: 'group.changed', groupId: g.id, deleted: true, at: '2026-12-23T10:00:00.000Z' },
      { type: 'device.changed', device: { id: d.id, groupIds: [], rev: d.rev + 1 } },
      { type: 'device.moved', deviceId: d.id, fromGroupId: g.id },
    ]);
    const dev = Device.parse((await s.t.inject({ url: `${DEVICES}/${d.id}` })).json());
    expect(dev.groupIds).toEqual([]);
    expect(dev.rev).toBe(d.rev + 1); // ADR-0004: membership changes bump rev (HAR-001 #1)
    expect((await s.t.inject({ url: GROUPS })).json().items).toEqual([]);
    const again = await s.t.inject({ method: 'DELETE', url: `${GROUPS}/${g.id}` });
    expect(again.statusCode).toBe(404);
  });
});

describe('group membership (FR-DEV-07)', () => {
  it('[FR-DEV-07] create with members; PUT members replaces them (sorted) and devices see it', async () => {
    const s = await setup();
    const a = await s.createDevice({ name: 'A' });
    const b = await s.createDevice({ name: 'B' });
    const c = await s.createDevice({ name: 'C' });
    const g = await s.createGroup('Lights', [a.id]);
    expect(g.deviceIds).toEqual([a.id]);
    s.t.events.length = 0;
    const res = await s.t.inject({
      method: 'PUT',
      url: `${GROUPS}/${g.id}/members`,
      payload: { deviceIds: [c.id, b.id, c.id] },
    });
    expect(res.statusCode).toBe(200);
    expect(Group.parse(res.json()).deviceIds).toEqual([b.id, c.id]);
    expect(s.t.events).toMatchObject([
      { type: 'group.changed', groupId: g.id, deleted: false, group: { deviceIds: [b.id, c.id] } },
      // a left, b and c joined: each gets a rev bump + device.changed (HAR-001 #1)
      { type: 'device.changed', device: { id: a.id, groupIds: [] } },
      { type: 'device.changed', device: { id: b.id, groupIds: [g.id] } },
      { type: 'device.changed', device: { id: c.id, groupIds: [g.id] } },
      // ADR-0011: every device whose group changed is logged as moved
      { type: 'device.moved', deviceId: a.id, fromGroupId: g.id },
      { type: 'device.moved', deviceId: b.id, toGroupId: g.id },
      { type: 'device.moved', deviceId: c.id, toGroupId: g.id },
    ]);
    const devA = Device.parse((await s.t.inject({ url: `${DEVICES}/${a.id}` })).json());
    const devB = Device.parse((await s.t.inject({ url: `${DEVICES}/${b.id}` })).json());
    expect(devA.groupIds).toEqual([]);
    expect(devB.groupIds).toEqual([g.id]);
    expect(devA.rev).toBe(a.rev + 2); // joined at group creation, left on PUT
    expect(devB.rev).toBe(b.rev + 1); // ADR-0004: membership changes bump rev
    const listed = (await s.t.inject({ url: `${DEVICES}?groupId=${g.id}` })).json().items;
    expect(listed.map((d: { id: string }) => d.id)).toEqual([b.id, c.id]);
    const cleared = await s.t.inject({
      method: 'PUT',
      url: `${GROUPS}/${g.id}/members`,
      payload: { deviceIds: [] },
    });
    expect(cleared.json().deviceIds).toEqual([]);
  });

  it('[FR-DEV-07] unknown device ids → 400 listing them, unknown group → 404, nothing changes', async () => {
    const s = await setup();
    const a = await s.createDevice();
    const g = await s.createGroup('G', [a.id]);
    const bad = await s.t.inject({
      method: 'PUT',
      url: `${GROUPS}/${g.id}/members`,
      payload: { deviceIds: [MISSING_DEVICE, a.id] },
    });
    expect(bad.statusCode).toBe(400);
    expect(error(bad)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { deviceIds: [MISSING_DEVICE] },
    });
    expect(s.t.deps.repos.groups.get(g.id)?.deviceIds).toEqual([a.id]);
    const missing = await s.t.inject({
      method: 'PUT',
      url: `${GROUPS}/${MISSING_GROUP}/members`,
      payload: { deviceIds: [a.id] },
    });
    expect(missing.statusCode).toBe(404);
    const create = await s.post(GROUPS, { name: 'H', deviceIds: [MISSING_DEVICE] });
    expect(create.statusCode).toBe(400);
    expect(error(create).details).toEqual({ deviceIds: [MISSING_DEVICE] });
    expect(s.t.deps.repos.groups.list().map((x) => x.name)).toEqual(['G']);
    const malformed = await s.t.inject({
      method: 'PUT',
      url: `${GROUPS}/${g.id}/members`,
      payload: { deviceIds: ['not-a-device'] },
    });
    expect(malformed.statusCode).toBe(400);
  });
});
