/** ADR-0015 on real WebSockets: members only get what they may see, and `access.changed`. */
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  API_PREFIX,
  LoginResponse,
  type CommandRecord,
  type Device,
  type Group,
  type User,
  type UserGroup,
  type UserGroupList,
} from '@nexus/contracts';
import { connect, startHub, type Hub, type TestClient } from './helpers.js';

let hub: Hub;
let admin: string;
let member: string;
let memberId: string;
let users: UserGroup;
let roomA: Group;
let roomB: Group;
let inA: Device;
let inB: Device;
let loose: Device;
let ws: TestClient;
let nonce = 0;

async function send<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await hub.api(admin, method, url, body);
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${text}`);
  return (text ? JSON.parse(text) : undefined) as T;
}
const lamp = (name: string, groupId?: string) =>
  send<Device>('POST', '/devices', {
    name,
    type: 'light',
    connection: 'simulator',
    capabilities: [{ name: 'power', type: 'boolean', writable: true }],
    adapterConfig: { tickMs: 0, latencyMs: 1 },
    ...(groupId ? { groupIds: [groupId] } : {}),
  });
const toggle = (d: Device) =>
  send<CommandRecord>('POST', `/devices/${d.id}/commands`, {
    type: 'toggle',
    capability: 'power',
  });
const grant = (...groups: Group[]) =>
  send('PUT', `/user-groups/${users.id}/grants`, { deviceGroupIds: groups.map((g) => g.id) });
const resultFor = (d: Device, c: CommandRecord) =>
  ws.waitFor('command:result', (m) => m.data.command.id === c.id);
/** Every frame received so far that mentions the id. */
const mentioning = (id: string, from = 0) =>
  ws.messages.slice(from).filter((m) => JSON.stringify(m).includes(id));
/** Makes sure nothing is still on its way, then returns the frame count. */
const settle = async () => {
  await ws.roundTrip(`n${++nonce}`);
  return ws.messages.length;
};
const accessChanges = () => ws.of('access.changed');

beforeEach(async () => {
  hub = await startHub();
  admin = await hub.login('android');
  // A new hub's "Everyone" shares every device group (D4): narrowed here to test single grants.
  for (const g of (await send<UserGroupList>('GET', '/user-groups')).items)
    await send('DELETE', `/user-groups/${g.id}`);
  roomA = await send<Group>('POST', '/groups', { name: 'A' });
  roomB = await send<Group>('POST', '/groups', { name: 'B' });
  inA = await lamp('in A', roomA.id);
  inB = await lamp('in B', roomB.id);
  loose = await lamp('loose');
  const password = randomBytes(12).toString('base64url');
  memberId = (await send<User>('POST', '/users', { username: 'member', password, role: 'member' }))
    .id;
  users = await send<UserGroup>('POST', '/user-groups', {
    name: 'Users',
    userIds: [memberId],
    deviceGroupIds: [roomA.id],
  });
  const res = await fetch(`${hub.base}${API_PREFIX}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'member', password, clientType: 'android' }),
  });
  member = LoginResponse.parse(await res.json()).token!;
  ws = await connect(hub.wsUrl, { bearer: member });
  await ws.hello();
  ws.subscribe();
  await settle();
});
afterEach(async () => {
  expect(ws.violations).toEqual([]);
  await ws.closeAndWait();
  await hub.close();
});

const HOME = 'net_00000000000000000000000001';

describe('realtime visibility (ADR-0015)', () => {
  it('sends only the granted group’s devices, groups and results', async () => {
    await toggle(inB);
    await toggle(loose);
    await send('PATCH', `/devices/${inB.id}`, { name: 'renamed B' });
    await send('PATCH', `/groups/${roomB.id}`, { name: 'B2' });
    const hidden = await lamp('new loose');
    await send('DELETE', `/devices/${hidden.id}`);
    await send('PATCH', `/devices/${inA.id}`, { name: 'renamed A' });
    await resultFor(inA, await toggle(inA));
    await settle();
    for (const id of [inB.id, loose.id, hidden.id, roomB.id]) expect(mentioning(id)).toEqual([]);
    expect(ws.of('device:changed').map((m) => m.data.device.id)).toContain(inA.id);
    expect(accessChanges()).toEqual([]);
  });

  it('a device created in or deleted from a granted group is announced', async () => {
    const d = await lamp('second A', roomA.id);
    await ws.waitFor('device:created', (m) => m.data.device.id === d.id);
    await send('DELETE', `/devices/${d.id}`);
    await ws.waitFor('device:deleted', (m) => m.data.deviceId === d.id);
  });

  it('sends access.changed after a grant change, then follows the new grants', async () => {
    await grant(roomA, roomB);
    const gained = await ws.waitFor('access.changed');
    expect(gained.data.access).toEqual({
      admin: false,
      deviceGroupIds: [roomA.id, roomB.id].sort(),
      networks: [{ id: HOME, name: 'Home', role: 'member', status: 'active' }],
    });
    await resultFor(inB, await toggle(inB));

    await grant();
    await ws.waitFor('access.changed', (m) => m.data.access.deviceGroupIds.length === 0);
    const from = await settle();
    await toggle(inA);
    await toggle(inB);
    await settle();
    expect(mentioning(inA.id, from)).toEqual([]);
    expect(mentioning(inB.id, from)).toEqual([]);
    expect(accessChanges()).toHaveLength(2);
  });

  it('sends access.changed when a device moves to a group that was not granted', async () => {
    const from = await settle();
    await send('POST', `/groups/${roomB.id}/members`, { deviceIds: [inA.id] });
    await ws.waitFor('access.changed');
    await settle();
    // The only mention of the device is none at all: the group it left is sent without it.
    expect(mentioning(inA.id, from)).toEqual([]);
    expect(mentioning(roomB.id, from)).toEqual([]);
    const after = ws.messages.length;
    await toggle(inA);
    await send('PATCH', `/devices/${inA.id}`, { name: 'gone' });
    await settle();
    expect(mentioning(inA.id, after)).toEqual([]);
    expect(accessChanges()).toHaveLength(1);

    await send('PATCH', `/devices/${inA.id}`, { groupIds: [roomA.id] });
    await ws.waitFor('access.changed', (m) => m.seq > after);
    await resultFor(inA, await toggle(inA));
  });

  it('a move between two granted groups changes no access', async () => {
    await grant(roomA, roomB);
    await ws.waitFor('access.changed');
    await send('POST', `/groups/${roomB.id}/members`, { deviceIds: [inA.id] });
    await ws.waitFor('device:changed', (m) => m.data.device.id === inA.id);
    await settle();
    expect(accessChanges()).toHaveLength(1);
  });

  it('deleting a granted group, or leaving the user group, takes access away', async () => {
    await send('DELETE', `/groups/${roomA.id}`);
    await ws.waitFor('group:changed', (m) => m.data.groupId === roomA.id && m.data.deleted);
    await ws.waitFor('access.changed');
    const from = await settle();
    await toggle(inA);
    await settle();
    expect(mentioning(inA.id, from)).toEqual([]);
    expect(accessChanges()).toHaveLength(1);
  });

  it('follows membership and role changes', async () => {
    await send('PUT', `/user-groups/${users.id}/members`, { userIds: [] });
    await ws.waitFor('access.changed', (m) => m.data.access.deviceGroupIds.length === 0);
    await send('PATCH', `/users/${memberId}`, { role: 'admin' });
    // Since 2.2.0 the account role grants no devices: the network role does.
    await send('PATCH', `/networks/${HOME}/members/${memberId}`, { role: 'admin' });
    await ws.waitFor('access.changed', (m) => m.data.access.admin);
    await resultFor(loose, await toggle(loose));
    await send('PATCH', `/users/${memberId}`, { role: 'member' });
    await send('PATCH', `/networks/${HOME}/members/${memberId}`, { role: 'member' });
    await ws.waitFor('access.changed', (m) => !m.data.access.admin && m.seq > 2);
    const from = await settle();
    await toggle(loose);
    await settle();
    expect(mentioning(loose.id, from)).toEqual([]);
  });

  it('an explicit device filter cannot reach a hidden device', async () => {
    ws.subscribe({ deviceIds: [inB.id, inA.id] });
    await settle();
    await toggle(inB);
    await resultFor(inA, await toggle(inA));
    await settle();
    expect(mentioning(inB.id)).toEqual([]);
  });
});
