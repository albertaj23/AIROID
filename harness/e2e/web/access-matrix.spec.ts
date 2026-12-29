/**
 * QA-002 (ADR-0015), G8: the access matrix at the system level. Two members in different user
 * groups, each in their own browser context, see only their devices; the admin moves a device
 * between the two granted device groups and both open pages follow; revoking a grant removes the
 * devices live. A socket per member records every frame, so nothing about a hidden device may
 * ever have reached them. Own hub, so its accounts and logins don't touch the shared one.
 */
import { randomBytes } from 'node:crypto';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  CommandRecord,
  CreateDeviceRequest,
  Device,
  DeviceListResponse,
  Group,
  GroupMembershipChange,
  SimulatorProfileList,
  User,
  UserGroup,
  UserGroupList,
} from '@nexus/contracts';
import { expectHubError, HubClient, type Credentials } from '../../src/client.js';
import { startHub, type HubProcess } from '../../src/server.js';
import { WsConnection, wsHeaders } from '../../src/ws.js';

const pw = () => `pw-${randomBytes(9).toString('base64url')}`;
const ADMIN: Credentials = { username: 'owner', password: pw() };

let hub: HubProcess;
const contexts: BrowserContext[] = [];
const sockets: WsConnection[] = [];

test.use({ storageState: { cookies: [], origins: [] } });
test.beforeAll(async () => {
  hub = await startHub({ seed: 7, bootstrap: ADMIN });
});
test.afterAll(async () => {
  for (const s of sockets) s.close();
  for (const c of contexts) await c.close();
  await hub?.dispose();
});

interface Member {
  id: string;
  api: HubClient;
  page: Page;
  socket: WsConnection;
}

async function signedIn(browser: Browser, id: string, who: Credentials): Promise<Member> {
  const context = await browser.newContext({ baseURL: hub.url });
  contexts.push(context);
  const res = await context.request.post('/api/v1/auth/login', {
    headers: { Origin: hub.url },
    data: { ...who, clientType: 'web' },
  });
  expect(res.status(), await res.text()).toBe(200);
  const api = new HubClient(hub.url);
  await api.login(who, 'android');
  const socket = await WsConnection.open(hub.url, wsHeaders(api), who.username);
  sockets.push(socket);
  await socket.hello();
  await socket.subscribe('all');
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.locator('.sync[data-status]')).toHaveAttribute('data-status', 'online');
  return { id, api, page, socket };
}

/** The page shows exactly these device cards. */
async function sees(member: Member, names: string[]) {
  await expect(member.page.getByRole('article')).toHaveCount(names.length);
  for (const name of names) await expect(member.page.getByRole('article', { name })).toBeVisible();
}

const frames = (m: Member, from = 0) => JSON.stringify(m.socket.received.slice(from));

test('[FR-AUTH-01][FR-RT-05][NFR-SEC-01] two members see only their own devices, live, through a move and a revoke @realtime', async ({
  browser,
}) => {
  const admin = new HubClient(hub.url);
  await admin.login(ADMIN, 'android');
  // A new hub's "Everyone" shares every device group (D4); this hub's owner decides per person.
  for (const g of (await admin.get('/user-groups', UserGroupList)).items)
    await admin.delete(`/user-groups/${g.id}`);
  const light = (await admin.get('/simulator/profiles', SimulatorProfileList)).items.find(
    (p) => p.profile === 'light',
  )!;
  const add = (name: string) =>
    admin.post(
      '/devices',
      CreateDeviceRequest.parse({
        name,
        type: light.type,
        connection: 'simulator',
        capabilities: light.capabilities,
        adapterConfig: { ...light.defaultConfig, latencyMs: 20 },
        initialState: { ...light.defaultState, power: false },
      }),
      Device,
    );
  const kettle = await add('Kitchen lamp');
  const bench = await add('Bench lamp');
  const car = await add('Garage lamp');
  const attic = await add('Attic lamp');
  const group = (name: string, deviceIds: string[]) =>
    admin.post('/groups', { name, deviceIds }, Group);
  const kitchen = await group('Kitchen', [kettle.id, bench.id]);
  const garage = await group('Garage', [car.id]);

  const account = async (username: string, deviceGroupId: string, userGroup: string) => {
    const who = { username, password: pw() };
    const user = await admin.post('/users', { ...who, role: 'member' }, User);
    const ug = await admin.post(
      '/user-groups',
      { name: userGroup, userIds: [user.id], deviceGroupIds: [deviceGroupId] },
      UserGroup,
    );
    return { who, userId: user.id, userGroupId: ug.id };
  };
  const a = await account('anna', kitchen.id, 'Family');
  const b = await account('ben', garage.id, 'Guests');
  const anna = await signedIn(browser, a.userId, a.who);
  const ben = await signedIn(browser, b.userId, b.who);

  // ---- each sees only their own; hidden ids answer 404, management 403 ----
  await sees(anna, ['Kitchen lamp', 'Bench lamp']);
  await sees(ben, ['Garage lamp']);
  const listed = async (m: Member) =>
    (await m.api.get('/devices', DeviceListResponse)).items.map((d) => d.id).sort();
  expect(await listed(anna)).toEqual([kettle.id, bench.id].sort());
  expect(await listed(ben)).toEqual([car.id]);
  await expectHubError(anna.api.get(`/devices/${car.id}`, Device), { status: 404 });
  await expectHubError(ben.api.get(`/devices/${kettle.id}`, Device), { status: 404 });
  await expectHubError(anna.api.get(`/devices/${attic.id}`, Device), { status: 404 });
  await expectHubError(anna.api.delete(`/devices/${kettle.id}`), { status: 403 });
  await anna.page.goto(`/devices/${car.id}`);
  await expect(anna.page.getByRole('heading', { name: 'Device not found' })).toBeVisible();
  await anna.page.goto('/');
  await sees(anna, ['Kitchen lamp', 'Bench lamp']);

  // A state change reaches only the member who may see the device.
  const toggle = { type: 'toggle', capability: 'power' } as const;
  await admin.post(`/devices/${kettle.id}/commands`, toggle, CommandRecord);
  await expect(
    anna.page.getByRole('article', { name: 'Kitchen lamp' }).getByRole('switch'),
  ).toHaveAttribute('aria-checked', 'true');
  await ben.socket.ping();
  for (const hidden of [kettle.id, bench.id, attic.id])
    expect(frames(ben), 'ben received nothing about it').not.toContain(hidden);
  for (const hidden of [car.id, attic.id])
    expect(frames(anna), 'anna received nothing about it').not.toContain(hidden);

  // ---- the admin moves a device from one granted group to the other ----
  const annaFrom = anna.socket.received.length;
  await admin.post(
    `/groups/${garage.id}/members`,
    { deviceIds: [kettle.id] },
    GroupMembershipChange,
  );
  await sees(anna, ['Bench lamp']);
  await sees(ben, ['Garage lamp', 'Kitchen lamp']);
  for (const m of [anna, ben]) await m.socket.waitFor((x) => x.type === 'access.changed', 'change');
  await expectHubError(anna.api.get(`/devices/${kettle.id}`, Device), { status: 404 });
  await expectHubError(anna.api.post(`/devices/${kettle.id}/commands`, toggle, CommandRecord), {
    status: 404,
  });
  // The new owner controls it from the open page; the old one hears nothing about it.
  const kettleSwitch = ben.page.getByRole('article', { name: 'Kitchen lamp' }).getByRole('switch');
  await expect(kettleSwitch).toHaveAttribute('aria-checked', 'true');
  const afterAccess = anna.socket.received.findIndex(
    (x, i) => i >= annaFrom && x.type === 'access.changed',
  );
  await kettleSwitch.click();
  await expect(kettleSwitch).toHaveAttribute('aria-checked', 'false');
  await anna.socket.ping();
  expect(frames(anna, afterAccess)).not.toContain(kettle.id);

  // ---- revoking a grant removes the devices from the open page ----
  await ben.page.goto(`/devices/${car.id}`);
  await expect(ben.page.getByRole('heading', { name: 'Garage lamp', level: 1 })).toBeVisible();
  await admin.put(`/user-groups/${b.userGroupId}/grants`, { deviceGroupIds: [] }, UserGroup);
  await expect(ben.page).toHaveURL(`${hub.url}/`);
  await sees(ben, []);
  expect(await listed(ben)).toEqual([]);
  await expectHubError(ben.api.get(`/devices/${car.id}`, Device), { status: 404 });
  const revokedAt = ben.socket.received.length;
  await admin.post(`/devices/${car.id}/commands`, toggle, CommandRecord);
  await ben.socket.ping();
  expect(frames(ben, revokedAt)).not.toContain(car.id);
  // anna is untouched by all of ben's changes.
  await sees(anna, ['Bench lamp']);
  expect([...anna.socket.errors, ...ben.socket.errors]).toEqual([]);
});
