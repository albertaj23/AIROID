/**
 * G7 — smoke test of the production build (EXECUTION_PLAN §7.1), REST part (HAR-001).
 *
 * Starts `node backend/dist/index.js` on a free port with a temp data dir and a bootstrap admin,
 * then walks the golden path over real HTTP as the two real clients do (android: Bearer token,
 * web: HttpOnly cookie + Origin). Every response is parsed with the contract schema.
 * WebSocket steps (device:updated < 1 s) are added by HAR-002.
 *
 * Output: one PASS/FAIL line per step with its duration; on failure the hub log tail; exit 1.
 */
import { randomBytes } from 'node:crypto';
import {
  CandidateListResponse,
  CommandPage,
  CommandRecord,
  CreateDeviceRequest,
  Device,
  DeviceListResponse,
  DeviceState,
  Group,
  GroupListResponse,
  HealthResponse,
  MeResponse,
  SESSION_COOKIE,
  SimulatorProfileList,
  WS_CLOSE,
  type CommandRequest,
  type SimulatorProfile,
} from '@nexus/contracts';
import { expectHubError, HubClient, type Credentials } from './client.js';
import { installNetGuard } from './net-guard.js';
import { prettyLogs, startHub, tail } from './server.js';
import { probeUpgrade, RealtimeMirror, WsConnection, wsHeaders } from './ws.js';

// AC10: the smoke client itself must never leave loopback; the hub gets the same guard below.
const netGuard = installNetGuard();

type Step = { name: string; ok: boolean; ms: number; detail?: string; logs?: string };
const steps: Step[] = [];

async function step(name: string, fn: () => Promise<string | void>) {
  const t0 = performance.now();
  const logStart = hub.logs().length;
  try {
    const detail = (await fn()) ?? undefined;
    steps.push({ name, ok: true, ms: performance.now() - t0, ...(detail ? { detail } : {}) });
  } catch (e) {
    steps.push({
      name,
      ok: false,
      ms: performance.now() - t0,
      detail: e instanceof Error ? e.message : String(e),
      // what the hub logged while this step ran (restarts keep appending to the same buffer)
      logs: prettyLogs(tail(hub.logs().slice(logStart), 40)),
    });
  }
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
function eq<T>(actual: T, expected: T, what: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
/** Values produced by an earlier step; a later step fails clearly if that step failed. */
function need<T>(v: T | undefined, what: string): T {
  if (v === undefined) throw new Error(`prerequisite missing: ${what} (an earlier step failed)`);
  return v;
}

/** Nearest-rank percentile. */
function percentile(sorted: number[], p: number): number {
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? Infinity;
}
async function timeRequests(n: number, fn: () => Promise<unknown>) {
  const times: number[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    await fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return { p50: percentile(times, 0.5), p95: percentile(times, 0.95), max: times.at(-1) ?? 0 };
}

const t0 = performance.now();
// Generated per run: never a real secret (AGENT_GUIDELINES §2).
const creds: Credentials = {
  username: 'smoke-admin',
  password: `smoke-${randomBytes(12).toString('base64url')}`,
};
const hub = await startHub({
  bootstrap: creds,
  seed: 7,
  env: { NEXUS_COMMAND_WAIT_MS: '5000', NEXUS_COMMAND_TIMEOUT_MS: '3000' },
  netGuard: true,
});

const android = new HubClient(hub.url);
const web = new HubClient(hub.url);
const anon = new HubClient(hub.url);

/** Polls a device until its status matches (the protocol module attaches devices async). */
async function waitForStatus(id: string, status: Device['status'], timeoutMs = 3000) {
  const deadline = performance.now() + timeoutMs;
  let last: Device | undefined;
  while (performance.now() < deadline) {
    last = await android.get(`/devices/${id}`, Device);
    if (last.status === status) return last;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`device ${id} not ${status} after ${timeoutMs} ms (is ${last?.status})`);
}

async function command(id: string, body: CommandRequest, client = android) {
  const res = await client.request('POST', `/devices/${id}/commands`, {
    body,
    schema: CommandRecord,
  });
  eq(res.status, 200, `command ${JSON.stringify(body)} HTTP status`);
  return res.data;
}

let light: Device | undefined;
let lightProfile: SimulatorProfile | undefined;
let resultVersion: number | undefined;
let group: Group | undefined;
let approved: Device | undefined;

// Realtime clients (HAR-002): one per auth style, following the ADR-0004 reconnect algorithm.
const mirrors: RealtimeMirror[] = [];
let firstBootId: string | undefined;
/** A Bearer socket that never subscribes: it may only get hello, server:status and pong. */
let idle: WsConnection | undefined;

/**
 * Sends a command and waits until every mirror's live socket delivered both `device:updated`
 * (with the command's resultVersion) and `command:result`. Returns the slowest delivery in ms,
 * measured from just before the POST.
 */
async function commandOverWs(id: string, body: CommandRequest, limitMs = 1000) {
  const conns = syncedMirrors().map((m) => need(m.current, 'mirror connection'));
  const from = conns.map((c) => c.received.length);
  const t0 = performance.now();
  const rec = await command(id, body);
  eq(rec.status, 'succeeded', 'command status');
  const version = need(rec.resultVersion, 'resultVersion');
  let worst = 0;
  await Promise.all(
    conns.map(async (c: WsConnection, i) => {
      const upd = await c.waitFor(
        (m) =>
          m.type === 'device:updated' &&
          (m.data as { state: DeviceState }).state.deviceId === id &&
          (m.data as { state: DeviceState }).state.version === version,
        `device:updated v${version}`,
        limitMs,
        from[i],
      );
      const res = await c.waitFor(
        (m) =>
          m.type === 'command:result' &&
          (m.data as { command: { id: string } }).command.id === rec.id,
        `command:result ${rec.id}`,
        limitMs,
        from[i],
      );
      worst = Math.max(worst, upd.at - t0, res.at - t0);
    }),
  );
  assert(worst < limitMs, `slowest realtime delivery ${worst.toFixed(0)} ms >= ${limitMs} ms`);
  return { rec, worst };
}

/** The realtime clients, or "prerequisite missing" when the WebSocket step did not sync them. */
function syncedMirrors() {
  if (mirrors.length !== 2 || mirrors.some((m) => m.syncs === 0))
    return need<RealtimeMirror[]>(undefined, 'synced web + android WebSockets');
  return mirrors;
}

function mirrorErrors() {
  return mirrors.flatMap((m, i) => m.errors.map((e) => `${i === 0 ? 'web' : 'android'} ${e}`));
}

try {
  await step('[AC-1] backend starts and reports healthy', async () => {
    const res = await fetch(`${hub.url}/api/v1/health`);
    const body = HealthResponse.parse(await res.json());
    return `version ${body.version}`;
  });

  await step('[AC-2] integrated server serves the React app', async () => {
    const res = await fetch(`${hub.url}/`);
    const html = await res.text();
    assert(res.ok && html.includes('<div id="root">'), `GET / -> ${res.status}, no #root`);
  });

  await step('[SRS-6.4] deep links fall back to the SPA', async () => {
    const res = await fetch(`${hub.url}/devices/some-id`);
    assert(res.ok && (await res.text()).includes('<div id="root">'), `deep link -> ${res.status}`);
  });

  await step(
    '[AC-4][FR-AUTH-01] android login (Bearer) and web login (HttpOnly cookie)',
    async () => {
      const a = await android.login(creds, 'android');
      eq(a.session.clientType, 'android', 'android session clientType');
      assert(android.cookies.size === 0, 'android login must not set a cookie');

      const w = await web.login(creds, 'web');
      eq(w.token, undefined, 'web login body token');
      const c = need(web.sessionCookie, `${SESSION_COOKIE} cookie`);
      assert(
        c.attributes.httponly === true,
        `cookie not HttpOnly: ${JSON.stringify(c.attributes)}`,
      );
      eq(String(c.attributes.samesite).toLowerCase(), 'strict', 'cookie SameSite');
      eq(c.attributes.path, '/', 'cookie Path');
      assert(web.token === undefined, 'web client must not hold a bearer token');

      const meA = await android.get('/auth/me', MeResponse);
      const meW = await web.get('/auth/me', MeResponse);
      eq(meA.session.clientType, 'android', 'GET /auth/me (bearer) clientType');
      eq(meW.session.clientType, 'web', 'GET /auth/me (cookie) clientType');
      eq(meA.user.username, creds.username, 'GET /auth/me username');
      assert(meA.session.id !== meW.session.id, 'android and web share a session id');
    },
  );

  await step('[AC-4][NFR-SEC-01] no session or a bad password -> 401 UNAUTHENTICATED', async () => {
    await expectHubError(anon.get('/auth/me', MeResponse), {
      status: 401,
      code: 'UNAUTHENTICATED',
    });
    await expectHubError(anon.get('/devices', DeviceListResponse), {
      status: 401,
      code: 'UNAUTHENTICATED',
    });
    await expectHubError(
      anon.post(
        '/auth/login',
        { ...creds, password: 'wrong-password-x', clientType: 'android' },
        null,
        {
          anonymous: true,
        },
      ),
      { status: 401, code: 'UNAUTHENTICATED' },
    );
  });

  await step(
    '[NFR-SEC-05] cookie session refuses a cross-origin state-changing request',
    async () => {
      await expectHubError(
        web.post('/groups', { name: 'csrf' }, Group, {
          headers: { origin: 'http://evil.example' },
        }),
        { status: 403, code: 'FORBIDDEN' },
      );
    },
  );

  await step(
    '[FR-RT-01][NFR-SEC-05] WS upgrade: 401 without a session; cookie needs a matching Origin; Bearer may omit it',
    async () => {
      const cases: Array<[string, Record<string, string>, number]> = [
        ['no session', {}, 401],
        ['cookie + same Origin', wsHeaders(web), 101],
        ['cookie, no Origin', wsHeaders(web, { origin: null }), 403],
        ['cookie + foreign Origin', wsHeaders(web, { origin: 'http://evil.example' }), 403],
        ['Bearer, no Origin', wsHeaders(android), 101],
        ['Bearer + foreign Origin', wsHeaders(android, { origin: 'http://evil.example' }), 403],
      ];
      const got = [];
      for (const [what, headers, expected] of cases) {
        const status = await probeUpgrade(hub.url, headers);
        got.push(`${what}: ${status}`);
        eq(status, expected, `upgrade with ${what}`);
      }
      return got.join(', ');
    },
  );

  await step(
    '[AC-5][FR-SIM-02] list simulator profiles, register a light, list devices',
    async () => {
      const profiles = await web.get('/simulator/profiles', SimulatorProfileList);
      lightProfile = need(
        profiles.items.find((p) => p.profile === 'light'),
        'light profile',
      );
      const body = CreateDeviceRequest.parse({
        name: 'Smoke Light',
        type: lightProfile.type,
        connection: 'simulator',
        capabilities: lightProfile.capabilities,
        metadata: { room: 'smoke-lab' },
        adapterConfig: { ...lightProfile.defaultConfig, latencyMs: 5 },
        initialState: lightProfile.defaultState,
      });
      // Registered by the web client (cookie + Origin on a POST), read back by android.
      const res = await web.request('POST', '/devices', { body, schema: Device });
      eq(res.status, 201, 'POST /devices status');
      light = res.data;
      eq(light.name, 'Smoke Light', 'device name');
      eq(light.connection, 'simulator', 'device connection');
      await waitForStatus(light.id, 'online');
      const list = await android.get('/devices', DeviceListResponse);
      const found = list.items.find((d) => d.id === light?.id);
      assert(found, `device ${light.id} missing from GET /devices`);
      eq(found.metadata, { room: 'smoke-lab' }, 'listed metadata');
      return `${profiles.items.length} profiles, device ${light.id}`;
    },
  );

  await step(
    '[AC-8][FR-RT-01] web (cookie + Origin) and android (Bearer) WebSockets: server:hello, subscribe, snapshot',
    async () => {
      for (const [name, client] of [
        ['web', web],
        ['android', android],
      ] as const) {
        const m = new RealtimeMirror(client, {
          name,
          backoffMs: [100, 1000],
          headers: () => wsHeaders(client),
        });
        mirrors.push(m);
        await m.start(5000);
      }
      idle = await WsConnection.open(hub.url, wsHeaders(android), 'unsubscribed');
      eq((await idle.hello()).bootId, mirrors[0]?.bootId, 'unsubscribed socket bootId');
      const [w, a] = mirrors as [RealtimeMirror, RealtimeMirror];
      eq(w.bootId, a.bootId, 'bootId seen by web vs android');
      firstBootId = w.bootId;
      const id = need(light, 'light').id;
      for (const m of mirrors) {
        const d = need(m.devices.get(id), `light in the ${m === w ? 'web' : 'android'} snapshot`);
        eq(d.status, 'online', 'mirrored status');
      }
      const errs = mirrorErrors();
      assert(errs.length === 0, errs.join('; '));
      return `bootId ${firstBootId}`;
    },
  );

  await step('[AC-5][FR-DEV-05] register and remove a second simulated device', async () => {
    const profiles = await android.get('/simulator/profiles', SimulatorProfileList);
    const plug = need(
      profiles.items.find((p) => p.profile === 'plug'),
      'plug profile',
    );
    const dev = await android.post(
      '/devices',
      {
        name: 'Smoke Plug',
        type: plug.type,
        connection: 'simulator',
        capabilities: plug.capabilities,
        adapterConfig: plug.defaultConfig,
        initialState: plug.defaultState,
      },
      Device,
    );
    assert(
      (await android.get('/devices', DeviceListResponse)).items.some((d) => d.id === dev.id),
      'plug not listed',
    );
    await android.delete(`/devices/${dev.id}`);
    await expectHubError(android.get(`/devices/${dev.id}`, Device), {
      status: 404,
      code: 'NOT_FOUND',
    });
    await expectHubError(android.get(`/devices/${dev.id}/state`, DeviceState), {
      status: 404,
      code: 'NOT_FOUND',
    });
    const after = await android.get('/devices', DeviceListResponse);
    assert(!after.items.some((d) => d.id === dev.id), 'removed device still listed');
  });

  await step(
    '[AC-6][FR-CMD-04][FR-CMD-06] set brightness -> succeeded, state confirmed',
    async () => {
      const id = need(light, 'light').id;
      const rec = await command(id, { type: 'set', capability: 'brightness', value: 60 });
      eq(rec.status, 'succeeded', 'command status');
      eq(rec.deviceId, id, 'command deviceId');
      resultVersion = need(rec.resultVersion, 'resultVersion on a succeeded command');
      const state = await android.get(`/devices/${id}/state`, DeviceState);
      eq(state.reported.brightness, 60, 'reported brightness');
      eq(state.version, resultVersion, 'state version vs resultVersion');
      eq(state.desired, {}, 'desired after success');
      return `resultVersion ${resultVersion}`;
    },
  );

  await step(
    '[AC-6][FR-CMD-03][NFR-SEC-03] out-of-range value -> 422 VALUE_OUT_OF_RANGE',
    async () => {
      const id = need(light, 'light').id;
      const err = await expectHubError(
        android.post(
          `/devices/${id}/commands`,
          { type: 'set', capability: 'brightness', value: 101 },
          CommandRecord,
        ),
        { status: 422, code: 'VALUE_OUT_OF_RANGE' },
      );
      const details = (err.body as { error: { details?: { commandId?: unknown } } }).error.details;
      assert(
        typeof details?.commandId === 'string',
        '422 error has no details.commandId (ADR-0005 A-004)',
      );
      const rejected = await android.get(`/commands/${details.commandId}`, CommandRecord);
      eq(rejected.status, 'rejected', 'stored status of the rejected command');
      const state = await android.get(`/devices/${id}/state`, DeviceState);
      eq(state.reported.brightness, 60, 'brightness unchanged after rejection');
      eq(state.version, resultVersion, 'version unchanged after rejection');
    },
  );

  await step('[AC-6][FR-CMD-01] toggle power (from the web client)', async () => {
    const id = need(light, 'light').id;
    const before = await web.get(`/devices/${id}/state`, DeviceState);
    const rec = await command(id, { type: 'toggle', capability: 'power' }, web);
    eq(rec.status, 'succeeded', 'toggle status');
    const after = await web.get(`/devices/${id}/state`, DeviceState);
    eq(after.reported.power, !before.reported.power, 'power after toggle');
    eq(after.version, rec.resultVersion, 'state version vs resultVersion');
    assert(after.version > before.version, 'version did not increase');
    return `power ${String(before.reported.power)} -> ${String(after.reported.power)}`;
  });

  await step(
    '[AC-8][FR-RT-02][FR-RT-03] command -> device:updated + command:result on both sockets < 1 s, seq strictly +1',
    async () => {
      const id = need(light, 'light').id;
      const { rec, worst } = await commandOverWs(id, {
        type: 'set',
        capability: 'brightness',
        value: 65,
      });
      resultVersion = rec.resultVersion;
      for (const m of mirrors) {
        const d = need(m.devices.get(id), 'mirrored light');
        eq(d.state?.reported.brightness, 65, 'mirrored brightness');
        eq(d.stateVersion, rec.resultVersion, 'mirrored state version');
      }
      // status changes arrive too (device:status, same version counter)
      const conns = syncedMirrors().map((m) => need(m.current, 'connection'));
      const from = conns.map((c) => c.received.length);
      await android.post(`/simulator/devices/${id}/connectivity`, { online: false }, Device);
      for (const [i, c] of conns.entries())
        await c.waitFor(
          (x) =>
            x.type === 'device:status' &&
            (x.data as { deviceId: string; status: string }).deviceId === id &&
            (x.data as { status: string }).status === 'offline',
          'device:status offline',
          1000,
          from[i],
        );
      await android.post(`/simulator/devices/${id}/connectivity`, { online: true }, Device);
      await mirrors[1]!.until(
        () => mirrors.every((m) => m.devices.get(id)?.status === 'online'),
        'light online again in both mirrors',
        1000,
      );
      const errs = mirrorErrors();
      assert(errs.length === 0, errs.join('; '));
      // Before client:subscribe only hello, server:status and pong are delivered (BE-008).
      const u = need(idle, 'unsubscribed socket');
      await u.ping();
      const leaked = u.received.filter(
        (m) => !['server:hello', 'server:status', 'pong'].includes(m.type),
      );
      assert(
        leaked.length === 0,
        `unsubscribed socket got ${leaked.map((m) => m.type).join(', ')}`,
      );
      assert(u.errors.length === 0, u.errors.join('; '));
      const seqs = conns.map((c) => c.received.at(-1)?.seq ?? 0);
      return `slowest delivery ${worst.toFixed(0)} ms; last seq web ${seqs[0]}, android ${seqs[1]}`;
    },
  );

  await step(
    '[FR-CMD-01][CCR-REV-001] same idempotencyKey twice -> one execution; other payload -> 409',
    async () => {
      const profile = need(lightProfile, 'light profile');
      // A slow device (300 ms per command), so the first retry really arrives while in flight.
      const dev = await android.post(
        '/devices',
        {
          name: 'Smoke Idempotency Light',
          type: profile.type,
          connection: 'simulator',
          capabilities: profile.capabilities,
          adapterConfig: { ...profile.defaultConfig, latencyMs: 300 },
          initialState: profile.defaultState,
        },
        Device,
      );
      await waitForStatus(dev.id, 'online');
      const before = await android.get(`/devices/${dev.id}/state`, DeviceState);
      const key = `smoke-${randomBytes(12).toString('base64url')}`;
      const toggle: CommandRequest = { type: 'toggle', capability: 'power', idempotencyKey: key };

      // 1. a retry while the first submission is still in flight -> the same command
      const [a, b] = await Promise.all([command(dev.id, toggle), command(dev.id, toggle)]);
      eq(b.id, a.id, 'in-flight retry command id');
      eq(a.status, 'succeeded', 'first submission status');
      eq(b.status, 'succeeded', 'in-flight retry status');
      eq(a.idempotencyKey, key, 'CommandRecord.idempotencyKey');
      assert(!('idempotencyKey' in a.request), 'CommandRecord.request must not carry the key');
      // 2. a retry after it finished -> the stored record
      const c = await command(dev.id, toggle, web);
      eq(c.id, a.id, 'late retry command id');
      eq(c.completedAt, a.completedAt, 'late retry completedAt');
      eq(c.resultVersion, a.resultVersion, 'late retry resultVersion');
      // executed exactly once: power flipped once, one version step, one command in history
      const after = await android.get(`/devices/${dev.id}/state`, DeviceState);
      eq(after.reported.power, !before.reported.power, 'power after 3 submissions (toggled once)');
      eq(after.version, a.resultVersion, 'state version vs resultVersion');
      const history = await android.get(`/devices/${dev.id}/commands`, CommandPage);
      eq(
        history.items.filter((r) => r.idempotencyKey === key).map((r) => r.id),
        [a.id],
        'commands stored under the key',
      );

      // 3. the same key with a different payload -> 409 CONFLICT naming the original command
      const conflict = await expectHubError(
        android.post(
          `/devices/${dev.id}/commands`,
          { type: 'set', capability: 'power', value: true, idempotencyKey: key },
          CommandRecord,
        ),
        { status: 409, code: 'CONFLICT' },
      );
      const cd = (conflict.body as { error: { details?: { commandId?: unknown } } }).error.details;
      eq(cd?.commandId, a.id, '409 details.commandId');
      eq(
        (await android.get(`/devices/${dev.id}/state`, DeviceState)).version,
        after.version,
        'version after the 409',
      );

      // 4. a rejected submission replays the same 422 with the same command id
      const badKey = `smoke-${randomBytes(12).toString('base64url')}`;
      const bad = { type: 'set', capability: 'brightness', value: 500, idempotencyKey: badKey };
      const r1 = await expectHubError(
        android.post(`/devices/${dev.id}/commands`, bad, CommandRecord),
        { status: 422, code: 'VALUE_OUT_OF_RANGE' },
      );
      const r2 = await expectHubError(
        android.post(`/devices/${dev.id}/commands`, bad, CommandRecord),
        { status: 422, code: 'VALUE_OUT_OF_RANGE' },
      );
      const id1 = (r1.body as { error: { details?: { commandId?: unknown } } }).error.details;
      const id2 = (r2.body as { error: { details?: { commandId?: unknown } } }).error.details;
      assert(typeof id1?.commandId === 'string', '422 without details.commandId');
      eq(id2?.commandId, id1.commandId, 'replayed 422 details.commandId');

      // 5. keys are per device: the same key on another device is a new command
      const other = await command(need(light, 'light').id, {
        type: 'set',
        capability: 'brightness',
        value: 55,
        idempotencyKey: key,
      });
      assert(
        other.id !== a.id,
        'same key on another device returned the first device\u2019s command',
      );
      eq(other.status, 'succeeded', 'same key on another device');
      resultVersion = other.resultVersion;

      await android.delete(`/devices/${dev.id}`);
      return `1 execution for 3 submissions, 409 on payload change`;
    },
  );

  await step(
    '[AC-6][FR-SIM-05][FR-CMD-07] offline device -> command failed DEVICE_OFFLINE -> back online',
    async () => {
      const id = need(light, 'light').id;
      const off = await android.post(
        `/simulator/devices/${id}/connectivity`,
        { online: false },
        Device,
      );
      eq(off.status, 'offline', 'status after going offline');
      const before = await android.get(`/devices/${id}/state`, DeviceState);
      const rec = await command(id, { type: 'set', capability: 'brightness', value: 30 });
      eq(rec.status, 'failed', 'command status while offline');
      eq(rec.error?.code, 'DEVICE_OFFLINE', 'command error code while offline');
      const st = await android.get(`/devices/${id}/state`, DeviceState);
      eq(st.reported.brightness, before.reported.brightness, 'brightness unchanged while offline');
      eq(st.desired, {}, 'desired cleared after failure');
      const on = await android.post(
        `/simulator/devices/${id}/connectivity`,
        { online: true },
        Device,
      );
      eq(on.status, 'online', 'status after going online');
      const ok = await command(id, { type: 'set', capability: 'brightness', value: 70 });
      eq(ok.status, 'succeeded', 'command after coming back online');
      resultVersion = ok.resultVersion;
    },
  );

  await step('[FR-DEV-07] create a group, set members, device shows the group', async () => {
    const id = need(light, 'light').id;
    const res = await web.request('POST', '/groups', {
      body: { name: 'Smoke Room', description: 'created by the smoke test' },
      schema: Group,
    });
    eq(res.status, 201, 'POST /groups status');
    group = await web.put(`/groups/${res.data.id}/members`, { deviceIds: [id] }, Group);
    eq(group.deviceIds, [id], 'group members');
    const dev = await android.get(`/devices/${id}`, Device);
    assert(dev.groupIds.includes(group.id), `device groupIds ${JSON.stringify(dev.groupIds)}`);
    const filtered = await android.get(`/devices?groupId=${group.id}`, DeviceListResponse);
    eq(
      filtered.items.map((d) => d.id),
      [id],
      'GET /devices?groupId=',
    );
    const groups = await android.get('/groups', GroupListResponse);
    assert(
      groups.items.some((g) => g.id === group?.id),
      'group not in GET /groups',
    );
  });

  await step(
    '[FR-DISC-05][FR-DISC-02] discovery scan -> approve a candidate -> it is a device',
    async () => {
      const scan = await android.post('/discovery/scan', {}, CandidateListResponse);
      const cand = need(
        scan.items.find((c) => c.status === 'pending'),
        'a pending candidate',
      );
      const res = await android.request('POST', `/discovery/candidates/${cand.id}/approve`, {
        body: { name: 'Approved Smoke Device' },
        schema: Device,
      });
      eq(res.status, 201, 'approve status');
      approved = res.data;
      eq(approved.name, 'Approved Smoke Device', 'approved device name');
      eq(approved.type, cand.type, 'approved device type');
      const list = await android.get('/devices', DeviceListResponse);
      assert(
        list.items.some((d) => d.id === approved?.id),
        'approved device not listed',
      );
      const cands = await android.get('/discovery/candidates', CandidateListResponse);
      eq(
        cands.items.find((c) => c.id === cand.id)?.status,
        'approved',
        'candidate status after approval',
      );
      return `${scan.items.length} candidates, approved ${cand.type}`;
    },
  );

  await step('[NFR-PERF-01] p95 of 50 GET /health < 500 ms', async () => {
    const r = await timeRequests(50, async () =>
      HealthResponse.parse(await (await fetch(`${hub.url}/api/v1/health`)).json()),
    );
    assert(r.p95 < 500, `p95 ${r.p95.toFixed(1)} ms`);
    return `p95 ${r.p95.toFixed(1)} ms`;
  });

  await step(
    '[NFR-PERF-01] p95 of 50 authenticated GET /devices?include=state < 500 ms',
    async () => {
      let n = 0;
      const r = await timeRequests(50, async () => {
        const list = await android.get('/devices?include=state', DeviceListResponse);
        assert(
          list.items.every((d) => d.state),
          'a device came back without state',
        );
        n = list.items.length;
      });
      assert(r.p95 < 500, `p95 ${r.p95.toFixed(1)} ms`);
      return `p95 ${r.p95.toFixed(1)} ms (p50 ${r.p50.toFixed(1)}, max ${r.max.toFixed(1)}, ${n} devices)`;
    },
  );

  await step(
    '[AC-9][NFR-REL-03] restart on the same data dir: devices, state and session survive',
    async () => {
      const id = need(light, 'light').id;
      const before = await android.get('/devices?include=state', DeviceListResponse);
      await hub.restart();
      const me = await android.get('/auth/me', MeResponse);
      eq(me.session.clientType, 'android', 'android session after restart');
      const after = await android.get('/devices?include=state', DeviceListResponse);
      eq(
        after.items.map((d) => d.id).sort(),
        before.items.map((d) => d.id).sort(),
        'device ids after restart',
      );
      const l = need(
        after.items.find((d) => d.id === id),
        'light after restart',
      );
      const prev = need(
        before.items.find((d) => d.id === id),
        'light before restart',
      );
      eq(l.state?.reported, prev.state?.reported, 'light reported state after restart');
      eq(l.state?.reported.brightness, 70, 'brightness after restart');
      assert(
        (l.state?.version ?? -1) >= (prev.state?.version ?? 0),
        'state version went backwards',
      );
      eq(l.groupIds, prev.groupIds, 'group membership after restart');
      // The simulator re-attaches persisted devices: a command works after the restart.
      await waitForStatus(id, 'online');
      const rec = await command(id, { type: 'set', capability: 'brightness', value: 45 });
      eq(rec.status, 'succeeded', 'command after restart');
      return `${after.items.length} devices kept`;
    },
  );

  await step(
    '[AC-13][FR-RT-04] after the restart both WebSockets reconnect: new bootId, cache dropped, resync, events < 1 s',
    async () => {
      const id = need(light, 'light').id;
      for (const m of syncedMirrors())
        await m.until(() => m.syncs >= 2, 'resync after restart', 10_000);
      const details = [];
      for (const [i, m] of mirrors.entries()) {
        const name = i === 0 ? 'web' : 'android';
        assert(m.bootId && m.bootId !== firstBootId, `${name}: bootId did not change`);
        const closed = m.events.find((e) => e.kind === 'closed');
        // Shutdown: exactly one server:status shutting_down, as the last frame before close 1001.
        const old = need(m.connections[0], 'first connection').received;
        const down = old.filter(
          (x) =>
            x.type === 'server:status' && (x.data as { status: string }).status === 'shutting_down',
        );
        eq(down.length, 1, `${name}: server:status shutting_down count`);
        eq(old.at(-1)?.type, 'server:status', `${name}: last frame before the shutdown close`);
        eq(
          closed && 'code' in closed ? closed.code : undefined,
          WS_CLOSE.shuttingDown,
          `${name}: close code on shutdown`,
        );
        assert(
          m.events.some((e) => e.kind === 'cache-cleared'),
          `${name}: cache not dropped on a new bootId`,
        );
        const conn = need(m.current, 'reconnected socket');
        eq(conn.received[0]?.type, 'server:hello', `${name}: first frame after reconnect`);
        eq(conn.received[0]?.seq, 1, `${name}: seq restarts at 1 on the new connection`);
        details.push(`${name} ${m.connections.length} connections`);
      }
      const rest = await android.get(`/devices/${id}/state`, DeviceState);
      for (const m of mirrors)
        eq(m.devices.get(id)?.state?.reported, rest.reported, 'resynced state vs REST');
      const { rec, worst } = await commandOverWs(id, {
        type: 'set',
        capability: 'brightness',
        value: 35,
      });
      resultVersion = rec.resultVersion;
      const errs = mirrorErrors();
      assert(errs.length === 0, errs.join('; '));
      for (const m of mirrors) await m.stop();
      // The unsubscribed socket saw the same shutdown.
      const u = need(idle, 'unsubscribed socket');
      eq((await u.closed).code, WS_CLOSE.shuttingDown, 'unsubscribed socket close code');
      return `${details.join(', ')}; delivery after restart ${worst.toFixed(0)} ms`;
    },
  );

  await step('[FR-AUTH-04] logout ends the session (401 afterwards)', async () => {
    // web: keep the cookie value so it can be replayed after the hub cleared it
    const oldCookie = need(web.sessionCookie, 'web session cookie').value;
    await web.logout();
    assert(!web.sessionCookie, 'logout did not clear the session cookie');
    await expectHubError(
      web.get('/auth/me', MeResponse, { headers: { cookie: `${SESSION_COOKIE}=${oldCookie}` } }),
      { status: 401, code: 'UNAUTHENTICATED' },
    );
    await android.logout();
    await expectHubError(android.get('/auth/me', MeResponse), {
      status: 401,
      code: 'UNAUTHENTICATED',
    });
  });
  await step(
    '[AC-10][NFR-REL-01] no non-loopback network access (hub process and smoke client)',
    async () => {
      const hubHits = hub.netViolations();
      const own = netGuard.violations.map((v) => `${v.api} ${v.host}:${v.port ?? ''}`);
      assert(
        hubHits.length === 0 && own.length === 0,
        `blocked outbound access: hub ${JSON.stringify(hubHits)}, smoke ${JSON.stringify(own)}`,
      );
    },
  );
} catch (e) {
  steps.push({
    name: 'smoke runner',
    ok: false,
    ms: 0,
    detail: e instanceof Error ? e.stack : String(e),
  });
} finally {
  idle?.close();
  await Promise.all(mirrors.map((m) => m.stop()));
  await hub.stop();
}

for (const s of steps) {
  console.log(
    `${s.ok ? 'PASS' : 'FAIL'}  ${s.name}  (${s.ms.toFixed(0)} ms)${s.detail ? ' — ' + s.detail : ''}`,
  );
}
const failed = steps.filter((s) => !s.ok);
const total = ((performance.now() - t0) / 1000).toFixed(1);
if (failed.length) {
  for (const s of failed) if (s.logs) console.log(`--- hub logs during "${s.name}" ---\n${s.logs}`);
  console.log(`--- hub logs (tail, data dir ${hub.dataDir}) ---\n${hub.logTail(30)}`);
  console.log(`smoke: ${failed.length} of ${steps.length} steps FAILED in ${total} s`);
  process.exit(1);
}
await hub.dispose();
console.log(`smoke: ${steps.length} steps passed in ${total} s`);
