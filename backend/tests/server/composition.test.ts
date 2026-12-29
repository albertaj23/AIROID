/**
 * Coordinator checks on the wired hub (W2 composition root):
 *  - route conformance: the server registers exactly the contract ROUTES (minus Wave 3 items),
 *  - unauthenticated sweep: every protected route answers 401 without a session (NFR-SEC-01/05),
 *  - golden path over HTTP on real SQLite, and persistence across a restart (NFR-REL-03).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  API_PREFIX,
  CommandRecord,
  Device,
  DeviceListResponse,
  DeviceState,
  EventPage,
  LoginResponse,
  ROUTES,
  ServerInfo,
  SimulatorProfileList,
  WS_PATH,
} from '@nexus/contracts';
import { loadConfig } from '../../src/server/config.js';
import { createNexusApp, type NexusApp } from '../../src/server/app.js';

/** Routes not yet delivered. Empty since BE-009 (events) and BE-010 (server info) merged. */
const WAVE3_PENDING = new Set<string>();
const PUBLIC = new Set(ROUTES.filter((r) => !r.auth).map((r) => r.operationId));
const env = {
  NEXUS_BOOTSTRAP_USER: 'admin',
  NEXUS_BOOTSTRAP_PASSWORD: 'correct-horse-battery',
  NEXUS_SIM_SEED: '7',
};
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-compose-'));
const config = {
  ...loadConfig({ NEXUS_DATA_DIR: dataDir, NEXUS_COMMAND_WAIT_MS: '3000' }),
  webDistDir: path.join(dataDir, 'no-web'),
};
const apps: NexusApp[] = [];
const boot = async () => {
  const a = await createNexusApp(config, { env });
  apps.push(a);
  return a;
};
afterAll(async () => {
  for (const a of apps) await a.app.close();
});

const sample = (p: string) =>
  `${API_PREFIX}${p}`
    .replace('/devices/:id', '/devices/dev_01JF8Z3W5Q9V2K7M4N6P8R0001')
    .replace('/groups/:id', '/groups/grp_01JF8Z3W5Q9V2K7M4N6P8R0001')
    .replace('/commands/:id', '/commands/cmd_01JF8Z3W5Q9V2K7M4N6P8R0001')
    .replace('/candidates/:id', '/candidates/cand_01JF8Z3W5Q9V2K7M4N6P8R0001');

describe('composition root', async () => {
  const hub = await boot();
  const { app } = hub;

  it('[NFR-MAINT-03] registers every contract route (except Wave 3 items) and nothing undeclared', () => {
    for (const r of ROUTES) {
      const has = app.hasRoute({ method: r.method, url: `${API_PREFIX}${r.path}` });
      expect(has, `${r.operationId} ${r.method} ${r.path}`).toBe(!WAVE3_PENDING.has(r.operationId));
    }
  });

  it('[FR-RT-01] wires the WebSocket hub at WS_PATH (BE-008)', () => {
    expect(hub.modules.websocket?.name).toBe('websocket');
    expect(app.hasRoute({ method: 'GET', url: WS_PATH })).toBe(true);
  });

  it('[NFR-SEC-01][NFR-SEC-04][NFR-SEC-05] every protected route rejects requests without a session', async () => {
    for (const r of ROUTES.filter(
      (x) => !PUBLIC.has(x.operationId) && !WAVE3_PENDING.has(x.operationId),
    )) {
      const res = await app.inject({
        method: r.method,
        url: sample(r.path),
        ...(r.body ? { payload: {} } : {}),
      });
      expect(res.statusCode, `${r.operationId}`).toBe(401);
      expect(res.json().error.code).toBe('UNAUTHENTICATED');
    }
    const bogus = await app.inject({
      method: 'GET',
      url: `${API_PREFIX}/devices`,
      headers: { authorization: 'Bearer not-a-real-token-0000000000000000000' },
    });
    expect(bogus.statusCode).toBe(401);
  });

  it('[AC-4][AC-5][AC-6][AC-15] golden path: login, register a simulated light, command it, read state', async () => {
    const login = await app.inject({
      method: 'POST',
      url: `${API_PREFIX}/auth/login`,
      payload: { username: 'admin', password: 'correct-horse-battery', clientType: 'android' },
    });
    expect(login.statusCode).toBe(200);
    const { token } = LoginResponse.parse(login.json());
    const h = { authorization: `Bearer ${token}` };

    const profiles = SimulatorProfileList.parse(
      (
        await app.inject({ method: 'GET', url: `${API_PREFIX}/simulator/profiles`, headers: h })
      ).json(),
    );
    const light = profiles.items.find((p) => p.profile === 'light')!;
    const created = await app.inject({
      method: 'POST',
      url: `${API_PREFIX}/devices`,
      headers: h,
      payload: {
        name: 'Bedroom Light',
        type: light.type,
        connection: 'simulator',
        capabilities: light.capabilities,
        adapterConfig: { ...light.defaultConfig, profile: 'light', latencyMs: 5 },
        initialState: light.defaultState,
      },
    });
    expect(created.statusCode).toBe(201);
    const device = Device.parse(created.json());

    // the protocol module attaches the new device (status unknown → online)
    await new Promise((r) => setTimeout(r, 20));
    const cmd = await app.inject({
      method: 'POST',
      url: `${API_PREFIX}/devices/${device.id}/commands`,
      headers: h,
      payload: { type: 'set', capability: 'brightness', value: 60 },
    });
    expect(cmd.statusCode).toBe(200);
    const record = CommandRecord.parse(cmd.json());
    expect(record.status).toBe('succeeded');

    const state = DeviceState.parse(
      (
        await app.inject({
          method: 'GET',
          url: `${API_PREFIX}/devices/${device.id}/state`,
          headers: h,
        })
      ).json(),
    );
    expect(state.reported.brightness).toBe(60);
    expect(state.version).toBe(record.resultVersion);
    expect(state.desired).toEqual({});

    const rejected = await app.inject({
      method: 'POST',
      url: `${API_PREFIX}/devices/${device.id}/commands`,
      headers: h,
      payload: { type: 'set', capability: 'brightness', value: 999 },
    });
    expect(rejected.statusCode).toBe(422);
    expect(rejected.json().error.code).toBe('VALUE_OUT_OF_RANGE');
  });

  it('[FR-LOG-01][FR-LOG-02][FR-LOG-04] the event manager is wired: boot, registration and command outcomes are logged', async () => {
    const login = await app.inject({
      method: 'POST',
      url: `${API_PREFIX}/auth/login`,
      payload: { username: 'admin', password: 'correct-horse-battery', clientType: 'android' },
    });
    const { token } = LoginResponse.parse(login.json());
    const res = await app.inject({
      method: 'GET',
      url: `${API_PREFIX}/events?limit=200`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    const types = EventPage.parse(res.json()).items.map((e) => e.type);
    expect(types).toContain('server.started');
    expect(types).toContain('device.registered');
    expect(types).toContain('command.succeeded');
    expect(types).toContain('command.failed');
  });

  it('[NFR-SEC-07][FR-UI-07] network module wired: /server/info reports this boot, local-only', async () => {
    const login = await app.inject({
      method: 'POST',
      url: `${API_PREFIX}/auth/login`,
      payload: { username: 'admin', password: 'correct-horse-battery', clientType: 'android' },
    });
    const { token } = LoginResponse.parse(login.json());
    const res = await app.inject({
      method: 'GET',
      url: `${API_PREFIX}/server/info`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    const info = ServerInfo.parse(res.json());
    expect(info.bootId).toBe(hub.bootId);
    expect(info).toMatchObject({
      lan: false,
      mdns: false,
      urls: [`http://127.0.0.1:${config.port}`],
    });
    expect(hub.modules.network?.name).toBe('network');
  });

  it('[NFR-REL-03][AC-9] devices and sessions survive a restart on the same database', async () => {
    const login = await app.inject({
      method: 'POST',
      url: `${API_PREFIX}/auth/login`,
      payload: { username: 'admin', password: 'correct-horse-battery', clientType: 'android' },
    });
    const { token } = LoginResponse.parse(login.json());
    const before = DeviceListResponse.parse(
      (
        await app.inject({
          method: 'GET',
          url: `${API_PREFIX}/devices?include=state`,
          headers: { authorization: `Bearer ${token}` },
        })
      ).json(),
    );
    expect(before.items.length).toBeGreaterThan(0);
    await app.close();
    apps.splice(apps.indexOf(hub), 1);

    const again = await boot();
    expect(again.bootId).not.toBe(hub.bootId);
    const after = DeviceListResponse.parse(
      (
        await again.app.inject({
          method: 'GET',
          url: `${API_PREFIX}/devices?include=state`,
          headers: { authorization: `Bearer ${token}` },
        })
      ).json(),
    );
    expect(after.items.map((d) => d.id)).toEqual(before.items.map((d) => d.id));
    expect(after.items[0]?.state?.reported.brightness).toBe(60);
  });
});
