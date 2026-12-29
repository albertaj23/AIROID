/**
 * QA-002 (ADR-0014), G9: one account's whole life across clients, on a production hub with the
 * `file` mail transport. Invitation by email → join on the web → sign in on Android
 * (`:core` CrossClientIT as the member) → the admin disables → every session ends (realtime
 * 4001) → enable → password reset by email → sign in again.
 *
 * The hub allows 10 logins a minute per address; this flow uses seven.
 */
import { randomBytes } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  AccountLink,
  CreateDeviceRequest,
  Device,
  Group,
  MeResponse,
  SimulatorProfileList,
  User,
  UserGroup,
  WS_CLOSE,
} from '@nexus/contracts';
import { expectHubError, HubClient, type Credentials } from '../../src/client.js';
import { gradleTail, runCrossClientIT } from '../../src/cross.js';
import { mailedLink } from '../../src/mail.js';
import { startHub, type HubProcess } from '../../src/server.js';
import { WsConnection, wsHeaders } from '../../src/ws.js';

const pw = () => `pw-${randomBytes(12).toString('base64url')}`;
const ADMIN: Credentials = { username: 'owner', password: pw() };
const MEMBER: Credentials = { username: 'robin', password: pw() };
const EMAIL = 'robin@example.com';

test.setTimeout(330_000);

let hub: HubProcess;
let context: BrowserContext | undefined;
const sockets: WsConnection[] = [];

test.beforeAll(async () => {
  hub = await startHub({
    bootstrap: ADMIN,
    seed: 5,
    netGuard: true,
    env: { NEXUS_MAIL_TRANSPORT: 'file' },
  });
});
test.afterAll(async () => {
  for (const s of sockets) s.close();
  await context?.close();
  await hub?.dispose();
});

async function webSignIn(page: Page, password: string) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(MEMBER.username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Devices', level: 1 })).toBeVisible();
}

async function choosePassword(page: Page, label: string, password: string, button: string) {
  await page.getByLabel(label, { exact: true }).fill(password);
  await page.getByLabel(`Confirm ${label.toLowerCase()}`).fill(password);
  await page.getByRole('button', { name: button, exact: true }).click();
}

test('[FR-AUTH-01][FR-AUTH-04][NFR-SEC-01] invite by email → join on web → Android sign-in → disable (4001) → reset → sign in again', async ({
  browser,
}, testInfo) => {
  const seen = new Set<string>();

  // ---- the admin: a lamp the member may use, one they may not, and the invitation ----
  const admin = new HubClient(hub.url);
  await admin.login(ADMIN, 'android');
  const light = (await admin.get('/simulator/profiles', SimulatorProfileList)).items.find(
    (p) => p.profile === 'light',
  )!;
  const addLight = (name: string) =>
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
  const shared = await addLight('Shared lamp');
  await addLight('Private lamp');
  const group = await admin.post('/groups', { name: 'Lounge', deviceIds: [shared.id] }, Group);
  const user = await admin.post(
    '/users',
    { username: MEMBER.username, email: EMAIL, role: 'member' },
    User,
  );
  expect(user.status).toBe('invited');
  expect(user.invitation?.link, 'with mail on, the link only travels by email').toBeUndefined();
  await admin.post(
    '/user-groups',
    { name: 'Family', userIds: [user.id], deviceGroupIds: [group.id] },
    UserGroup,
  );

  // ---- join on the web, from the mailed link ----
  const join = await mailedLink(hub.dataDir, EMAIL, 'join', seen);
  context = await browser.newContext({ baseURL: hub.url });
  const page = await context.newPage();
  await page.goto(join.path);
  await expect(page.getByText(EMAIL)).toBeVisible();
  await choosePassword(page, 'Password', MEMBER.password, 'Join');
  await expect(page.getByRole('heading', { name: 'Devices', level: 1 })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Shared lamp' })).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(1);

  // ---- Android: the real client signs in as the member and commands the lamp ----
  await page.goto(`/devices/${shared.id}`);
  const power = page.getByRole('switch', { name: 'Power' });
  await power.click();
  await expect(power).toHaveAttribute('aria-checked', 'true');
  const gradle = runCrossClientIT({
    url: hub.url,
    username: MEMBER.username,
    password: MEMBER.password,
    deviceId: shared.id,
  });
  const result = await gradle.done;
  await testInfo.attach('gradle-output.txt', { body: gradle.output(), contentType: 'text/plain' });
  expect(result.code, gradleTail(gradle.output())).toBe(0);
  expect(gradle.output(), 'the test ran, not skipped').toMatch(/CrossClientIT.*PASSED/);
  await expect(power).toHaveAttribute('aria-checked', 'false');

  // ---- two live sessions: one socket with the browser's cookie, one as Android ----
  const android = new HubClient(hub.url);
  await android.login(MEMBER, 'android');
  const cookie = (await context.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
  const webSocket = await WsConnection.open(hub.url, { cookie, origin: hub.url }, 'web session');
  const androidSocket = await WsConnection.open(hub.url, wsHeaders(android), 'android session');
  sockets.push(webSocket, androidSocket);
  await webSocket.hello();
  await androidSocket.hello();

  // ---- disable ----
  await admin.post(`/users/${user.id}/disable`, undefined, User);
  for (const socket of [webSocket, androidSocket])
    expect((await socket.closed).code, socket.name).toBe(WS_CLOSE.unauthenticated);
  await expect(page.getByRole('heading', { name: 'Sign in to AIROID' })).toBeVisible();
  await expectHubError(android.get('/auth/me', MeResponse), { status: 401 });
  await expectHubError(new HubClient(hub.url).login(MEMBER, 'android'), { status: 401 });
  await expectHubError(admin.post(`/users/${user.id}/password-reset`, undefined, AccountLink), {
    status: 409,
  });

  // ---- enable, reset by email, sign in again ----
  await admin.post(`/users/${user.id}/enable`, undefined, User);
  await expectHubError(android.get('/auth/me', MeResponse), { status: 401 });
  await admin.post(`/users/${user.id}/password-reset`, undefined, AccountLink);
  const reset = await mailedLink(hub.dataDir, EMAIL, 'reset', seen);
  const oldPassword = MEMBER.password;
  MEMBER.password = pw();
  await page.goto(reset.path);
  await choosePassword(page, 'New password', MEMBER.password, 'Set new password');
  await expect(page.getByRole('status')).toContainText('Your password was changed');
  await expectHubError(
    new HubClient(hub.url).login({ ...MEMBER, password: oldPassword }, 'android'),
    { status: 401 },
  );
  await webSignIn(page, MEMBER.password);
  await expect(page.getByRole('article', { name: 'Shared lamp' })).toBeVisible();
  await new HubClient(hub.url).login(MEMBER, 'android');

  for (const token of seen) expect(hub.logs(), 'no link token in the log').not.toContain(token);
  expect(hub.netViolations()).toEqual([]);
});
