/**
 * G9 — networks across clients (QA-003, ADR-0016), on one fresh production hub:
 *   A sets up the hub and makes a hub code. B signs up on the web and creates a network with it.
 *   C signs up with the Android :core client (harness/android, CrossNetworksIT) and joins it with
 *   the join code. C controls B's lamp and B's page shows it. A and B cannot see each other's
 *   devices by any REST route or WebSocket frame, and nor can S, signed up and in no network.
 *   B removes C on the web: C's live view loses the lamp at once, REST answers 404 and the old join
 *   code is refused.
 * Passwords are generated per run; the join code reaches Gradle through its environment.
 */
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  API_PREFIX,
  Device,
  DeviceListResponse,
  Group,
  IssuedHubCode,
  LoginResponse,
  NetworkMemberList,
  type RouteDef,
} from '@nexus/contracts';
import { HubClient, type Credentials } from '../../src/client.js';
import { gradleTail, REPO_ROOT, runGradle, type GradleRun } from '../../src/cross.js';
import { installNetGuard } from '../../src/net-guard.js';
import { concretePath, protectedRoutes } from '../../src/security/routes.js';
import { startHub, type HubProcess } from '../../src/server.js';
import { WsConnection, wsHeaders } from '../../src/ws.js';
import { slideConfirm } from '../web/support.js';

const GRADLE_TIMEOUT_MS = Number(process.env.NEXUS_CROSS_TIMEOUT_MS ?? 240_000);
const netGuard = installNetGuard();

test.describe.configure({ mode: 'serial' });
test.setTimeout(GRADLE_TIMEOUT_MS + 60_000);
test.use({ storageState: { cookies: [], origins: [] } });

const password = () => `cross-${randomBytes(12).toString('base64url')}`;
const who = (username: string): Credentials => ({ username, password: password() });
const A = who('anna');
const B = who('ben');
const C = who('cara');
const S = who('stranger');
const NOBODY = 'usr_00000000000000000000000000';
const CODE = /^[0-9A-Z]{5}-[0-9A-Z]{5}$/;

let hub: HubProcess;
let gradle: GradleRun | undefined;
const sockets: WsConnection[] = [];

test.beforeAll(async () => {
  hub = await startHub({ seed: 23, netGuard: true });
});

test.afterAll(async () => {
  for (const s of sockets) s.close();
  gradle?.kill();
  await gradle?.done;
  await hub?.dispose();
});

/** A request with the client's Bearer token; the body and status, never thrown. */
async function raw(client: HubClient, method: string, url: string, body?: unknown) {
  const res = await fetch(`${hub.url}${url}`, {
    method,
    headers: {
      authorization: `Bearer ${client.token!}`,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, text: await res.text() };
}

interface Home {
  network: string;
  group: string;
  device: string;
  command: string;
  userGroup: string;
  user: string;
  /** Every id and name another account must never receive. */
  secrets: string[];
}

/** A lamp in a group, one command, all made by the network's own admin. */
async function furnish(
  api: HubClient,
  network: string,
  lamp: string,
  room: string,
  userId: string,
) {
  const made = await raw(api, 'POST', `${API_PREFIX}/devices`, {
    name: lamp,
    type: 'light',
    connection: 'simulator',
    capabilities: [{ name: 'power', type: 'boolean', writable: true }],
    adapterConfig: { tickMs: 0, latencyMs: 5 },
    networkId: network,
  });
  expect(made.status, made.text).toBe(201);
  const device = Device.parse(JSON.parse(made.text));
  const grouped = await raw(api, 'POST', `${API_PREFIX}/groups`, {
    name: room,
    deviceIds: [device.id],
    networkId: network,
  });
  expect(grouped.status, grouped.text).toBe(201);
  const group = Group.parse(JSON.parse(grouped.text));
  const ran = await raw(api, 'POST', `${API_PREFIX}/devices/${device.id}/commands`, {
    type: 'set',
    capability: 'power',
    value: false,
  });
  expect(ran.status, ran.text).toBe(200);
  const command = (JSON.parse(ran.text) as { id: string }).id;
  const groups = JSON.parse((await raw(api, 'GET', `${API_PREFIX}/user-groups`)).text) as {
    items: { id: string; networkId: string }[];
  };
  const userGroup = groups.items.find((g) => g.networkId === network)!.id;
  return {
    network,
    group: group.id,
    device: device.id,
    command,
    userGroup,
    user: userId,
    secrets: [device.id, lamp, group.id, room, command, userGroup],
  } satisfies Home;
}

/** Calls every signed-in REST route aimed at `other`, plus the list filters; none may answer with it. */
async function sweep(label: string, api: HubClient, other: Home) {
  const ids = {
    device: other.device,
    group: other.group,
    command: other.command,
    userGroup: other.userGroup,
    network: other.network,
    user: other.user,
  };
  const bodies: Record<string, unknown> = {
    executeCommand: { type: 'toggle', capability: 'power' },
    executeGroupCommand: { capability: 'power', value: true },
  };
  // These end or change the caller's own sessions.
  const skip = ['logout', 'changePassword', 'revokeSession', 'revokeOtherSessions'];
  const calls: [string, string, unknown][] = protectedRoutes()
    .filter((r: RouteDef) => !skip.includes(r.operationId))
    .map((r) => [
      r.method,
      // The hub owner does manage accounts (disable, delete): aim those at nobody.
      concretePath(r, r.path.startsWith('/users') ? { ...ids, user: NOBODY } : ids),
      r.body ? (bodies[r.operationId] ?? {}) : undefined,
    ]);
  for (const q of [
    '/devices?include=state',
    `/devices?include=state&groupId=${other.group}`,
    '/events?limit=200',
    `/events?deviceId=${other.device}`,
    `/events?groupId=${other.group}`,
    `/events?networkId=${other.network}`,
  ])
    calls.push(['GET', `${API_PREFIX}${q}`, undefined]);
  // An error may repeat the id the caller sent; anything else of theirs may not appear.
  for (const [method, url, body] of calls) {
    const res = await raw(api, method, url, body);
    let text = res.text;
    for (const sent of Object.values(ids)) if (url.includes(sent)) text = text.replaceAll(sent, '');
    // The hub owner is told the names, ids and admins of every network (ADR-0016), not devices.
    for (const s of other.secrets)
      expect(text.includes(s), `${label}: ${method} ${url} -> ${res.status} shows ${s}`).toBe(
        false,
      );
    expect(res.status, `${label}: ${method} ${url}`).toBeLessThan(500);
  }
}

const silent = (label: string, socket: WsConnection, other: Home, from = 0) => {
  const text = JSON.stringify(socket.received.slice(from).map((m) => m.data));
  for (const s of other.secrets) expect(text.includes(s), `${label} frame shows ${s}`).toBe(false);
};

test('[FR-AUTH-01][FR-RT-02][NFR-SEC-01] sign-up on web and Android, join, control, isolation, removal', async ({
  page,
}, testInfo) => {
  // ---- A sets up the hub (from the hub's own machine: no setup code) ----
  const setup = await fetch(`${hub.url}${API_PREFIX}/auth/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...A, clientType: 'android' }),
  });
  expect(setup.status).toBe(200);
  const anna = new HubClient(hub.url);
  const annaLogin = await anna.login(A, 'android');
  const home = await furnish(
    anna,
    'net_00000000000000000000000001',
    'Annas lamp',
    'Annas room',
    annaLogin.user.id,
  );
  const made = await raw(anna, 'POST', `${API_PREFIX}/hub/codes`);
  expect(made.status).toBe(201);
  const hubCode = IssuedHubCode.parse(JSON.parse(made.text)).code;

  // ---- B signs up on the web and creates a network ----
  await page.goto(`${hub.url}/login`);
  await page.getByRole('link', { name: 'Create an account' }).click();
  await page.getByLabel('Username').fill(B.username);
  await page.getByLabel('Password', { exact: true }).fill(B.password);
  await page.getByLabel('Confirm password').fill(B.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: /Start my own|Create a network/ }).click();
  await page.getByLabel('Network name').fill('Bens flat');
  await page.getByLabel('Hub code').fill(hubCode);
  await page.getByRole('button', { name: 'Create network' }).click();
  const joinCode = (await page.getByRole('status', { name: 'The join code' }).textContent())!;
  expect(joinCode).toMatch(CODE);
  await page.getByRole('button', { name: 'Done, go to your home' }).click();

  const ben = new HubClient(hub.url);
  const benLogin = await ben.login(B, 'android');
  const bensNetworks = JSON.parse((await raw(ben, 'GET', `${API_PREFIX}/networks`)).text) as {
    items: { id: string; name: string; role: string }[];
  };
  expect(bensNetworks.items).toMatchObject([{ name: 'Bens flat', role: 'admin' }]);

  // ---- S signs up and joins nothing ----
  const signup = await fetch(`${hub.url}${API_PREFIX}/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...S, clientType: 'android' }),
  });
  expect(signup.status).toBe(200);
  const stranger = new HubClient(hub.url);
  stranger.token = LoginResponse.parse(await signup.json()).token!;

  // ---- live views open before B's things exist ----
  const open = async (label: string, api: HubClient) => {
    const c = await WsConnection.open(hub.url, wsHeaders(api), label);
    sockets.push(c);
    await c.hello();
    await c.subscribe('all');
    return c;
  };
  const annaWs = await open('anna', anna);
  const strangerWs = await open('stranger', stranger);
  const benWs = await open('ben', ben);
  const bens = await furnish(
    ben,
    bensNetworks.items[0]!.id,
    'Bens lamp',
    'Bens room',
    benLogin.user.id,
  );
  await page.goto(`${hub.url}/devices/${bens.device}`);
  const power = page.getByRole('switch', { name: /power/i });
  await expect(power).toHaveAttribute('aria-checked', 'false', { timeout: 10_000 });
  // Anna's lamp changes while everyone is watching.
  await raw(anna, 'POST', `${API_PREFIX}/devices/${home.device}/commands`, {
    type: 'toggle',
    capability: 'power',
  });

  try {
    // ---- C: Android ----
    gradle = runGradle(
      [
        '--console=plain',
        '--init-script',
        path.join(REPO_ROOT, 'harness', 'android', 'cross-networks.init.gradle'),
        ':core:integrationTest',
        '--tests',
        '*CrossNetworksIT*',
        `-PnexusUrl=${hub.url}`,
      ],
      GRADLE_TIMEOUT_MS,
      {
        NEXUS_IT_MEMBER: C.username,
        NEXUS_IT_MEMBER_PASSWORD: C.password,
        NEXUS_IT_JOIN_CODE: joinCode,
        NEXUS_IT_LAMP: bens.device,
        NEXUS_IT_OTHER_LAMP: home.device,
      },
    );
    const g = gradle;
    const gradleDone = g.done.then((r) => {
      if (r.code !== 0)
        throw new Error(
          `Gradle CrossNetworksIT exited ${r.code ?? r.signal}${r.timedOut ? ' (timed out)' : ''}\n${gradleTail(g.output())}`,
        );
      return r;
    });
    gradleDone.catch(() => undefined);

    // ---- B sees C's command ----
    await Promise.race([
      expect(power, 'B sees what C did').toHaveAttribute('aria-checked', 'true', {
        timeout: GRADLE_TIMEOUT_MS,
      }),
      gradleDone.then(() => {
        throw new Error(`Gradle ended before turning the lamp on\n${gradleTail(g.output())}`);
      }),
    ]);

    // ---- isolation, with C in B's network ----
    const cara = new HubClient(hub.url);
    const caraLogin = await cara.login(C, 'android');
    const caraWs = await open('cara', cara);
    await sweep('A at B', anna, bens);
    await sweep('B at A', ben, home);
    await sweep('stranger at A', stranger, home);
    await sweep('stranger at B', stranger, bens);
    await sweep('C at A', cara, home);
    // The sweep changed nothing of anyone's.
    for (const [api, h] of [
      [anna, home],
      [ben, bens],
    ] as const) {
      const items = DeviceListResponse.parse(
        JSON.parse((await raw(api, 'GET', `${API_PREFIX}/devices`)).text),
      ).items;
      expect(items.map((d) => [d.id, d.groupIds])).toEqual([[h.device, [h.group]]]);
    }
    silent('A', annaWs, bens);
    silent('B', benWs, home);
    silent('stranger', strangerWs, home);
    silent('stranger', strangerWs, bens);
    silent('C', caraWs, home);
    expect(JSON.stringify(benWs.received), 'control: B does hear about B').toContain(bens.device);

    // ---- B removes C on the web ----
    const members = NetworkMemberList.parse(
      JSON.parse((await raw(ben, 'GET', `${API_PREFIX}/networks/${bens.network}/members`)).text),
    );
    expect(members.items.map((m) => m.username).sort()).toEqual([B.username, C.username]);
    await page.goto(`${hub.url}/networks/${bens.network}`);
    await page.getByRole('button', { name: `Remove ${C.username}` }).click();
    const before = caraWs.received.length;
    const annaBefore = annaWs.received.length;
    await slideConfirm(
      page.getByRole('alertdialog').getByRole('button', { name: 'Slide to remove' }),
    );
    await caraWs.waitFor((m) => m.type === 'access.changed', 'C is told at once', 2_000, before);
    const after = caraWs.received.length;
    const ran = await raw(ben, 'POST', `${API_PREFIX}/devices/${bens.device}/commands`, {
      type: 'toggle',
      capability: 'power',
    });
    expect(ran.status).toBe(200);
    await benWs.waitFor(
      (m) => m.type === 'command:result' && JSON.stringify(m.data).includes(bens.device),
      'the change after removal',
      5_000,
    );
    // Subscribing again, also by id, brings nothing back. The pong closes the window.
    await caraWs.subscribe({ deviceIds: [bens.device] });
    await caraWs.subscribe('all');
    await raw(ben, 'POST', `${API_PREFIX}/devices/${bens.device}/commands`, {
      type: 'toggle',
      capability: 'power',
    });
    await caraWs.ping();
    silent('C after removal', caraWs, bens, after);
    silent('A', annaWs, bens, annaBefore);
    for (const [method, url] of [
      ['GET', `${API_PREFIX}/devices/${bens.device}`],
      ['GET', `${API_PREFIX}/devices/${bens.device}/state`],
      ['GET', `${API_PREFIX}/devices/${bens.device}/commands`],
      ['GET', `${API_PREFIX}/commands/${bens.command}`],
    ] as const)
      expect((await raw(cara, method, url)).status, url).toBe(404);
    expect(caraLogin.user.role).toBe('member');
    expect(
      (await raw(cara, 'POST', `${API_PREFIX}/networks/join`, { code: joinCode })).status,
    ).toBe(403);

    // ---- Gradle must pass: its live store emptied, REST 404, old code refused ----
    const r = await gradleDone;
    expect(r.code).toBe(0);
    expect(g.output()).toContain('CrossNetworksIT > ');
    expect(g.output()).toMatch(/CrossNetworksIT > .*PASSED/);
    for (const s of sockets) expect(s.errors, 'socket seq/contract errors').toEqual([]);
    expect(hub.netViolations(), 'hub non-loopback access').toEqual([]);
    expect(netGuard.violations, 'runner non-loopback access').toEqual([]);
    for (const secret of [joinCode, joinCode.replace('-', ''), hubCode, B.password, C.password])
      expect(hub.logs().includes(secret), 'a code or password in the hub log').toBe(false);
  } finally {
    await testInfo.attach('gradle-output.txt', {
      body: gradle?.output() ?? '',
      contentType: 'text/plain',
    });
    await testInfo.attach('hub-log.txt', { body: hub.logTail(400), contentType: 'text/plain' });
  }
});
