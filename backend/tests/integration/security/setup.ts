/**
 * TST-003 harness for in-process security suites: the real composition root (createNexusApp) on a
 * temp SQLite file, a bootstrap admin with a fresh random password, every domain event recorded,
 * and optionally a loopback listener for WebSocket and raw-socket probes.
 *
 * Login is rate limited per IP (10/min), so every helper login uses its own fake remote address.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { InjectOptions, LightMyRequestResponse } from 'fastify';
import {
  API_PREFIX,
  CommandRecord,
  CreateDeviceRequest,
  Device,
  Group,
  LoginResponse,
  SESSION_COOKIE,
  WS_PATH,
  CandidateListResponse,
  UserGroup,
  MeResponse,
} from '@nexus/contracts';
import type { DomainEvent } from '../../../src/core/bus.js';
import type { Clock } from '../../../src/core/clock.js';
import { createNexusApp, type NexusApp } from '../../../src/server/app.js';
import { loadConfig, type NexusConfig } from '../../../src/server/config.js';
import { validBodies } from '../../../../harness/src/security/fuzz.js';
import { stateFingerprint, waitForQuietCommands } from '../../../../harness/src/security/state.js';
import { ROUTES } from '@nexus/contracts';

export const USERNAME = 'admin';

export interface SecurityHub {
  nexus: NexusApp;
  config: NexusConfig;
  dataDir: string;
  password: string;
  /** Every domain event published after the hub was built. */
  events: DomainEvent[];
  inject(opts: InjectOptions): Promise<LightMyRequestResponse>;
  /** Logs in from a fresh fake IP (never rate limited). */
  login(clientType: 'web' | 'android'): Promise<string>;
  /** GET with a Bearer token; throws unless 200. */
  get(token: string, path: string): Promise<unknown>;
  /** Origin a browser on this hub would send (http://<Host of inject requests>). */
  origin: string;
  /** Listening address, after listen(). */
  base?: string;
  host?: string;
  wsUrl?: string;
  listen(): Promise<void>;
  close(): Promise<void>;
}

let ipCounter = 0;
/** A fresh, never-reused fake client address (each gets its own login budget). */
export const freshIp = () => {
  ipCounter += 1;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
};

/** The Host header light-my-request sends by default. */
export const INJECT_HOST = 'localhost:80';

export async function startSecurityHub(
  opts: { clock?: Clock; config?: Partial<NexusConfig>; logger?: boolean } = {},
): Promise<SecurityHub> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-sec-'));
  const password = randomBytes(15).toString('base64url');
  const config: NexusConfig = {
    ...loadConfig({ NEXUS_DATA_DIR: dataDir, NEXUS_COMMAND_WAIT_MS: '3000' }),
    webDistDir: path.join(dataDir, 'no-web'),
    ...opts.config,
  };
  const nexus = await createNexusApp(config, {
    env: {
      NEXUS_BOOTSTRAP_USER: USERNAME,
      NEXUS_BOOTSTRAP_PASSWORD: password,
      NEXUS_SIM_SEED: '3',
    },
    ...(opts.clock ? { clock: opts.clock } : {}),
    ...(opts.logger ? { logger: true } : {}),
  });
  const events: DomainEvent[] = [];
  nexus.deps.bus.subscribe((e) => events.push(e));
  await nexus.app.ready();

  const hub: SecurityHub = {
    nexus,
    config,
    dataDir,
    password,
    events,
    origin: `http://${INJECT_HOST.replace(/:80$/, '')}`,
    inject: (o) => nexus.app.inject(o),
    login: async (clientType) => {
      const res = await nexus.app.inject({
        method: 'POST',
        url: `${API_PREFIX}/auth/login`,
        remoteAddress: freshIp(),
        payload: { username: USERNAME, password, clientType },
      });
      if (res.statusCode !== 200) throw new Error(`login failed: ${res.statusCode} ${res.body}`);
      if (clientType === 'android') return LoginResponse.parse(res.json()).token!;
      const c = res.cookies.find((x) => x.name === SESSION_COOKIE);
      if (!c) throw new Error('no session cookie');
      return c.value;
    },
    get: async (token, p) => {
      const res = await nexus.app.inject({
        method: 'GET',
        url: `${API_PREFIX}${p}`,
        headers: { authorization: `Bearer ${token}` },
      });
      if (res.statusCode !== 200) throw new Error(`GET ${p} -> ${res.statusCode} ${res.body}`);
      return res.json();
    },
    listen: async () => {
      await nexus.app.listen({ port: 0, host: '127.0.0.1' });
      const addr = nexus.app.server.address();
      if (!addr || typeof addr === 'string') throw new Error('no address');
      hub.host = `127.0.0.1:${addr.port}`;
      hub.base = `http://${hub.host}`;
      hub.wsUrl = `ws://${hub.host}${WS_PATH}`;
    },
    close: async () => {
      await nexus.app.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
  return hub;
}

export interface Fixtures {
  /** Real ids by prefix (dev, grp, cmd, cand), for withRealIds / concretePath. */
  byPrefix: Record<string, string>;
  /** Real ids by kind (device, group, command, candidate), for concretePath. */
  byKind: Record<string, string>;
}

const route = (op: string) => ROUTES.find((r) => r.operationId === op)!;

/**
 * One of everything: a group, a quiet simulated device (no drift, 1 ms latency) in that group, a
 * finished command on it, and a pending discovery candidate.
 */
export async function createFixtures(hub: SecurityHub, token: string): Promise<Fixtures> {
  const auth = { authorization: `Bearer ${token}` };
  const post = async (url: string, payload: unknown, status: number) => {
    const res = await hub.inject({
      method: 'POST',
      url: `${API_PREFIX}${url}`,
      headers: auth,
      payload: payload as object,
    });
    if (res.statusCode !== status) throw new Error(`POST ${url} -> ${res.statusCode} ${res.body}`);
    return res.json() as unknown;
  };
  const group = Group.parse(
    await post('/groups', { name: `Fixture ${randomBytes(3).toString('hex')}` }, 201),
  );
  const body = CreateDeviceRequest.parse(
    validBodies(route('createDevice'), { grp: group.id }).find(
      (b) =>
        Array.isArray((b as { capabilities: unknown[] }).capabilities) &&
        (b as { capabilities: unknown[] }).capabilities.length > 2,
    ),
  );
  const device = Device.parse(
    await post('/devices', { ...body, adapterConfig: { tickMs: 0, latencyMs: 1 } }, 201),
  );
  // The simulator attaches the device asynchronously; wait until it is online.
  for (let i = 0; i < 200; i++) {
    const d = Device.parse(await hub.get(token, `/devices/${device.id}`));
    if (d.status === 'online') break;
    await new Promise((r) => setImmediate(r));
  }
  const cmd = CommandRecord.parse(
    await post(`/devices/${device.id}/commands`, { type: 'toggle', capability: 'power' }, 200),
  );
  const scan = CandidateListResponse.parse(await post('/discovery/scan', {}, 200));
  const cand = scan.items.find((c) => c.status === 'pending');
  if (!cand) throw new Error('discovery produced no candidate');
  const me = MeResponse.parse(await hub.get(token, '/auth/me')).user;
  const userGroup = UserGroup.parse(
    await post('/user-groups', { name: `Fixture ${randomBytes(3).toString('hex')}` }, 201),
  );
  return {
    byPrefix: {
      dev: device.id,
      grp: group.id,
      cmd: cmd.id,
      cand: cand.id,
      ugr: userGroup.id,
      usr: me.id,
    },
    byKind: {
      device: device.id,
      group: group.id,
      command: cmd.id,
      network: 'net_00000000000000000000000001',
      candidate: cand.id,
      userGroup: userGroup.id,
    },
  };
}

export const fingerprint = (hub: SecurityHub, token: string) =>
  stateFingerprint((p) => hub.get(token, p));

/** Waits (bounded) until no command on any device is still pending, so fingerprints are stable. */
export const quiet = (hub: SecurityHub, token: string) =>
  waitForQuietCommands((p) => hub.get(token, p));
