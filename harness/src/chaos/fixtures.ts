/**
 * Shared pieces of the TST-001 chaos scenarios: a production hub with a generated admin, simulated
 * lights, an observer socket straight to the hub (the ground truth for every state version), a
 * one-shot raw HTTP request (one fresh TCP connection, so a proxy fault hits exactly it), and the
 * convergence check between a ChaosClient and REST.
 */
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import {
  CommandRecord,
  CreateDeviceRequest,
  Device,
  DeviceListResponse,
  SimulatorProfileList,
  type CommandRequest,
  type DeviceState,
} from '@nexus/contracts';
import { HubClient, type Credentials } from '../client.js';
import { startHub, type HubOptions, type HubProcess } from '../server.js';
import { WsConnection, wsHeaders, type Received } from '../ws.js';
import type { ChaosClient } from './client.js';

export interface ChaosHub {
  hub: HubProcess;
  creds: Credentials;
  /** Android-style client straight to the hub (not through any proxy). */
  api: HubClient;
}

/** A production hub (temp dir, free port, guard on) and a signed-in direct API client. */
export async function startChaosHub(
  env: Record<string, string> = {},
  opts: Partial<HubOptions> = {},
): Promise<ChaosHub> {
  const creds: Credentials = {
    username: 'chaos-admin',
    password: `chaos-${randomBytes(12).toString('base64url')}`,
  };
  const hub = await startHub({ bootstrap: creds, seed: 13, netGuard: true, env, ...opts });
  const api = new HubClient(hub.url);
  await api.login(creds, 'android');
  return { hub, creds, api };
}

/** A new Bearer session on the hub (each simulated client has its own). */
export async function newToken(base: ChaosHub): Promise<string> {
  const c = new HubClient(base.hub.url);
  await c.login(base.creds, 'android');
  return c.token!;
}

/** Registers a simulated light; `latencyMs` is how long the simulator takes per command. */
export async function createLight(
  api: HubClient,
  name: string,
  opts: { latencyMs?: number; power?: boolean } = {},
): Promise<Device> {
  const profiles = await api.get('/simulator/profiles', SimulatorProfileList);
  const light = profiles.items.find((p) => p.profile === 'light');
  if (!light) throw new Error('no light simulator profile');
  return api.post(
    '/devices',
    CreateDeviceRequest.parse({
      name,
      type: light.type,
      connection: 'simulator',
      capabilities: light.capabilities,
      adapterConfig: { ...light.defaultConfig, latencyMs: opts.latencyMs ?? 5 },
      initialState: { ...light.defaultState, power: opts.power ?? false },
    }),
    Device,
  );
}

export function command(api: HubClient, deviceId: string, body: CommandRequest) {
  return api.request('POST', `/devices/${deviceId}/commands`, { body, schema: CommandRecord });
}

export async function restDevices(api: HubClient) {
  return (await api.get('/devices?include=state', DeviceListResponse)).items;
}

/**
 * An observer socket straight to the hub: every `device:updated` it sees is the hub's state at
 * that version, so a chaos client's applied states can be checked against it.
 */
export class Observer {
  /** deviceId → version → state. */
  readonly states = new Map<string, Map<number, DeviceState>>();
  private constructor(readonly conn: WsConnection) {
    conn.onMessage((m) => this.record(m));
  }
  static async open(base: ChaosHub): Promise<Observer> {
    const conn = await WsConnection.open(base.hub.url, wsHeaders(base.api), 'observer');
    await conn.hello();
    const o = new Observer(conn);
    await conn.subscribe('all');
    return o;
  }
  stateAt(deviceId: string, version: number): DeviceState | undefined {
    return this.states.get(deviceId)?.get(version);
  }
  close() {
    this.conn.close();
  }
  private record(m: Received) {
    if (m.type !== 'device:updated') return;
    const s = (m.data as { state: DeviceState }).state;
    let byVersion = this.states.get(s.deviceId);
    if (!byVersion) this.states.set(s.deviceId, (byVersion = new Map()));
    byVersion.set(s.version, s);
  }
}

/**
 * Differences between what the client holds and the hub's REST state (empty = converged):
 * the same devices, and per device the same state version, reported, desired and status.
 */
export async function divergence(client: ChaosClient, api: HubClient): Promise<string[]> {
  const rest = await restDevices(api);
  const out: string[] = [];
  const ids = new Set(rest.map((d) => d.id));
  for (const id of client.devices.keys())
    if (!ids.has(id)) out.push(`${id}: held by the client but not on the hub`);
  for (const d of rest) {
    const held = client.devices.get(d.id);
    if (!held?.state) {
      out.push(`${d.id}: missing in the client`);
      continue;
    }
    const s = d.state!;
    if (held.state.version !== s.version)
      out.push(`${d.id}: version ${held.state.version}, hub ${s.version}`);
    if (JSON.stringify(sorted(held.state.reported)) !== JSON.stringify(sorted(s.reported)))
      out.push(
        `${d.id}: reported ${JSON.stringify(held.state.reported)}, hub ${JSON.stringify(s.reported)}`,
      );
    if (JSON.stringify(sorted(held.state.desired)) !== JSON.stringify(sorted(s.desired)))
      out.push(
        `${d.id}: desired ${JSON.stringify(held.state.desired)}, hub ${JSON.stringify(s.desired)}`,
      );
    if (held.status !== d.status) out.push(`${d.id}: status ${held.status}, hub ${d.status}`);
  }
  return out;
}

/** Waits until the client matches REST (re-checked after every client change). */
export async function converge(
  client: ChaosClient,
  api: HubClient,
  timeoutMs = 5000,
): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  let last: string[];
  for (;;) {
    last = await divergence(client, api);
    if (last.length === 0) return;
    const left = deadline - performance.now();
    if (left <= 0) break;
    // Wait for the client's next change; re-read REST after 200 ms anyway, since the hub may
    // still have been moving when it was read.
    await client.changed(Math.min(left, 200));
  }
  throw new Error(
    `${client.name} did not converge within ${timeoutMs} ms:\n  ${last.join('\n  ')}`,
  );
}

/**
 * Applied states that disagree with the hub's state at that version (as the observer saw it).
 * Empty when every state the client applied was really the hub's state at that version.
 */
export function wrongContent(client: ChaosClient, observer: Observer): string[] {
  const out: string[] = [];
  for (const a of client.applied) {
    if (a.group !== 'state' || !a.reported) continue;
    const truth = observer.stateAt(a.deviceId, a.version);
    if (truth && JSON.stringify(sorted(truth.reported)) !== JSON.stringify(sorted(a.reported)))
      out.push(
        `${a.deviceId} v${a.version}: applied ${JSON.stringify(a.reported)}, hub had ${JSON.stringify(truth.reported)}`,
      );
  }
  return out;
}

function sorted(o: Record<string, unknown>): Array<[string, unknown]> {
  return Object.entries(o).sort(([a], [b]) => a.localeCompare(b));
}

export interface RawResponse {
  status: number;
  body: string;
}

/**
 * One HTTP request on its own fresh TCP connection (no keep-alive pool), with a timeout. Used to
 * aim a proxy fault at exactly one request. Rejects on timeout or a connection error.
 */
export function rawRequest(
  baseUrl: string,
  method: string,
  path: string,
  opts: { token?: string; body?: unknown; timeoutMs?: number } = {},
): Promise<RawResponse> {
  const u = new URL(path, baseUrl);
  const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: u.hostname,
      port: u.port,
      path: u.pathname + u.search,
      method,
      agent: false,
      headers: {
        accept: 'application/json',
        connection: 'close',
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(body
          ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }
          : {}),
      },
    });
    const timer = setTimeout(
      () =>
        req.destroy(
          new Error(`${method} ${path}: no response within ${opts.timeoutMs ?? 2000} ms`),
        ),
      opts.timeoutMs ?? 2000,
    );
    req.on('response', (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d: string) => (text += d));
      res.on('end', () => {
        clearTimeout(timer);
        resolve({ status: res.statusCode ?? 0, body: text });
      });
      res.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
    req.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    req.end(body);
  });
}
