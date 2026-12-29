/**
 * WS integration harness (BE-008): the real composition root on an ephemeral port with a temp
 * SQLite file, and `ws` clients that validate every frame against the contract and check that
 * `seq` goes up by exactly one.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import {
  API_PREFIX,
  LoginResponse,
  SESSION_COOKIE,
  ServerMessage,
  WS_PATH,
  type ServerMessageType,
} from '@nexus/contracts';
import type { Clock } from '../../../src/core/clock.js';
import { createNexusApp, type NexusApp } from '../../../src/server/app.js';
import { loadConfig, type NexusConfig } from '../../../src/server/config.js';
import type { WebSocketHub } from '../../../src/websocket/index.js';

export const USERNAME = 'admin';
const DEFAULT_WAIT_MS = 3000;

export interface Hub {
  nexus: NexusApp;
  config: NexusConfig;
  base: string;
  wsUrl: string;
  host: string;
  ws: WebSocketHub;
  login(clientType: 'web' | 'android'): Promise<string>;
  /** REST call with a Bearer token, through the real HTTP server. */
  api(token: string, method: string, url: string, body?: unknown): Promise<Response>;
  close(): Promise<void>;
}

export async function startHub(
  opts: { clock?: Clock; config?: Partial<NexusConfig> } = {},
): Promise<Hub> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-ws-'));
  const password = randomBytes(12).toString('base64url');
  const config: NexusConfig = {
    ...loadConfig({ NEXUS_DATA_DIR: dataDir }),
    webDistDir: path.join(dataDir, 'no-web'),
    ...opts.config,
  };
  const nexus = await createNexusApp(config, {
    env: {
      NEXUS_BOOTSTRAP_USER: USERNAME,
      NEXUS_BOOTSTRAP_PASSWORD: password,
      NEXUS_SIM_SEED: '7',
    },
    ...(opts.clock ? { clock: opts.clock } : {}),
  });
  await nexus.app.listen({ port: 0, host: '127.0.0.1' });
  const addr = nexus.app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('no address');
  const host = `127.0.0.1:${addr.port}`;
  const base = `http://${host}`;
  let closed = false;
  return {
    nexus,
    config,
    base,
    host,
    wsUrl: `ws://${host}${WS_PATH}`,
    ws: nexus.modules.websocket as WebSocketHub,
    login: async (clientType) => {
      const res = await fetch(`${base}${API_PREFIX}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: USERNAME, password, clientType }),
      });
      if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
      if (clientType === 'android') return LoginResponse.parse(await res.json()).token!;
      const cookie = res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
      if (!cookie) throw new Error('no session cookie');
      return cookie.split(';')[0]!.slice(SESSION_COOKIE.length + 1);
    },
    api: (token, method, url, body) =>
      fetch(`${base}${API_PREFIX}${url}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
    close: async () => {
      if (closed) return;
      closed = true;
      await nexus.app.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

export interface Credentials {
  bearer?: string;
  /** Raw Authorization header (overrides `bearer`). */
  authorization?: string;
  cookie?: string;
  origin?: string;
  autoPong?: boolean;
}

/** Outcome of an upgrade attempt: an open client, or the HTTP status that refused it. */
export async function tryConnect(
  url: string,
  creds: Credentials,
): Promise<{ client?: TestClient; status?: number; opened: boolean }> {
  const headers: Record<string, string> = {};
  if (creds.bearer !== undefined) headers.authorization = `Bearer ${creds.bearer}`;
  if (creds.authorization !== undefined) headers.authorization = creds.authorization;
  if (creds.cookie !== undefined) headers.cookie = `${SESSION_COOKIE}=${creds.cookie}`;
  if (creds.origin !== undefined) headers.origin = creds.origin;
  const ws = new WebSocket(url, { headers, autoPong: creds.autoPong ?? true });
  const client = new TestClient(ws);
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve({ client, opened: true }));
    ws.once('unexpected-response', (_req, res) => {
      resolve({ status: res.statusCode, opened: false });
      res.resume();
      ws.terminate();
    });
    ws.once('error', (err) => reject(err));
  });
}

export async function connect(url: string, creds: Credentials): Promise<TestClient> {
  const r = await tryConnect(url, creds);
  if (!r.client) throw new Error(`upgrade refused: ${r.status}`);
  return r.client;
}

type Msg<T extends ServerMessageType> = Extract<ServerMessage, { type: T }>;

export class TestClient {
  readonly messages: ServerMessage[] = [];
  /** Contract or seq violations seen on this connection (tests assert it stays empty). */
  readonly violations: string[] = [];
  readonly closed: Promise<{ code: number; reason: string }>;
  private listeners = new Set<() => void>();

  constructor(readonly ws: WebSocket) {
    ws.on('message', (raw) => {
      const text = String(raw);
      const parsed = ServerMessage.safeParse(JSON.parse(text));
      if (!parsed.success) {
        this.violations.push(`invalid message: ${text.slice(0, 200)}`);
      } else {
        const prev = this.messages.at(-1)?.seq ?? 0;
        if (parsed.data.seq !== prev + 1)
          this.violations.push(`seq ${parsed.data.seq} after ${prev}`);
        if (this.messages.length === 0 && parsed.data.type !== 'server:hello')
          this.violations.push(`first message is ${parsed.data.type}`);
        this.messages.push(parsed.data);
      }
      for (const l of [...this.listeners]) l();
    });
    this.closed = new Promise((resolve) => {
      ws.once('close', (code, reason) => {
        resolve({ code, reason: String(reason) });
        for (const l of [...this.listeners]) l();
      });
    });
  }

  of<T extends ServerMessageType>(type: T): Msg<T>[] {
    return this.messages.filter((m): m is Msg<T> => m.type === type);
  }

  /** Waits until a received message of `type` matches `pred` (also checks messages already received). */
  waitFor<T extends ServerMessageType>(
    type: T,
    pred: (m: Msg<T>) => boolean = () => true,
    timeoutMs = DEFAULT_WAIT_MS,
  ): Promise<Msg<T>> {
    return new Promise((resolve, reject) => {
      const check = () => {
        const hit = this.of(type).find(pred);
        if (hit) {
          done();
          resolve(hit);
        } else if (this.ws.readyState === WebSocket.CLOSED) {
          done();
          reject(new Error(`socket closed while waiting for ${type}`));
        }
      };
      const timer = setTimeout(() => {
        done();
        reject(new Error(`timed out waiting for ${type}`));
      }, timeoutMs);
      const done = () => {
        clearTimeout(timer);
        this.listeners.delete(check);
      };
      this.listeners.add(check);
      check();
    });
  }

  hello(): Promise<Msg<'server:hello'>> {
    return this.waitFor('server:hello');
  }

  send(msg: unknown): void {
    this.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }

  subscribe(scope: 'all' | { deviceIds: string[] } = 'all'): void {
    this.send({ type: 'client:subscribe', data: { scope } });
  }

  /** client:ping → pong round trip: proves every earlier frame from this client was processed. */
  async roundTrip(nonce: string): Promise<void> {
    this.send({ type: 'client:ping', data: { nonce } });
    await this.waitFor('pong', (m) => m.data.nonce === nonce);
  }

  async closeAndWait(): Promise<void> {
    if (this.ws.readyState !== WebSocket.CLOSED) this.ws.close(1000);
    await this.closed;
  }
}

/** Waits for a condition that changes in response to socket events (polls each event loop turn). */
export async function until(cond: () => boolean, what: string, timeoutMs = DEFAULT_WAIT_MS) {
  const start = performance.now();
  while (!cond()) {
    if (performance.now() - start > timeoutMs) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setImmediate(r));
  }
}
