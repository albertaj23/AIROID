/**
 * Realtime test clients for the hub WebSocket (HAR-002; ADR-0004, EXECUTION_PLAN §4.4).
 *
 *  - `probeUpgrade(url, headers)`: sends a raw upgrade request and returns the HTTP status (101 on
 *    success), so the auth/Origin rules can be checked without a socket ever opening.
 *  - `WsConnection`: one socket (Node's global WebSocket). Every message is checked against the
 *    contract; `seq` must start at 1 and go up by exactly 1; `bootId` must not change on one
 *    connection. Problems are collected in `errors` (asserted by the caller). Unknown types are
 *    kept but not parsed (forward compatibility).
 *  - `RealtimeMirror`: a client that follows the ADR-0004 algorithm (back off, wait for hello,
 *    drop the cache when `bootId` changed, subscribe, snapshot, merge per field group by version)
 *    and keeps reconnecting until stopped; used for the restart/resync smoke step.
 */
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import {
  DeviceListResponse,
  PROTOCOL_VERSION,
  ServerMessage,
  WS_PATH,
  type ClientMessage,
  type DeviceState,
} from '@nexus/contracts';
import type { HubClient } from './client.js';

export type WsHeaders = Record<string, string>;

/** Headers a real client sends on the upgrade: Bearer (android) or cookie + Origin (web). */
export function wsHeaders(client: HubClient, opts: { origin?: string | null } = {}): WsHeaders {
  const h: WsHeaders = {};
  if (client.token) h.authorization = `Bearer ${client.token}`;
  if (client.cookies.size) {
    h.cookie = [...client.cookies.values()].map((c) => `${c.name}=${c.value}`).join('; ');
    // A browser always sends Origin on a WebSocket handshake.
    if (opts.origin !== null) h.origin = opts.origin ?? client.origin;
  } else if (opts.origin) h.origin = opts.origin;
  return h;
}

export function wsUrl(baseUrl: string): string {
  return `${baseUrl.replace(/^http/, 'ws')}${WS_PATH}`;
}

/** Raw upgrade request; resolves with the HTTP status (101 = the socket would open). */
export function probeUpgrade(
  baseUrl: string,
  headers: WsHeaders,
  timeoutMs = 3000,
): Promise<number> {
  const u = new URL(WS_PATH, baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: u.hostname,
      port: u.port,
      path: u.pathname,
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': randomBytes(16).toString('base64'),
        ...headers,
      },
      timeout: timeoutMs,
      // The hub closes the connection after refusing an upgrade: a pooled one may be reset.
      agent: false,
    });
    req.on('upgrade', (res, socket) => {
      socket.destroy();
      resolve(res.statusCode ?? 101);
    });
    req.on('response', (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('timeout', () =>
      req.destroy(new Error(`upgrade probe timed out after ${timeoutMs} ms`)),
    );
    req.on('error', reject);
    req.end();
  });
}

/** One received frame. `msg` is contract-parsed for known types, raw JSON otherwise. */
export interface Received {
  type: string;
  seq: number;
  bootId: string;
  data: unknown;
  /** performance.now() when it arrived. */
  at: number;
  known: boolean;
}

type Waiter = {
  pred: (m: Received) => boolean;
  from: number;
  resolve: (m: Received) => void;
};

const KNOWN = new Set(ServerMessage.options.map((o) => o.shape.type.value as string));

export class WsConnection {
  readonly received: Received[] = [];
  /** Contract violations, seq gaps, bootId changes. Empty on a healthy connection. */
  readonly errors: string[] = [];
  readonly closed: Promise<{ code: number; reason: string }>;
  private waiters: Waiter[] = [];
  private listeners: Array<(m: Received) => void> = [];
  private isClosed = false;
  private closeInfo: { code: number; reason: string } | undefined;

  private constructor(
    readonly name: string,
    private readonly ws: WebSocket,
  ) {
    this.closed = new Promise((resolve) => {
      ws.addEventListener('close', (e) => {
        this.isClosed = true;
        this.closeInfo = { code: e.code, reason: e.reason };
        resolve(this.closeInfo);
      });
    });
    ws.addEventListener('message', (e) => this.handle(e.data));
  }

  /** Opens a socket; rejects when it does not open within `timeoutMs`. */
  static open(baseUrl: string, headers: WsHeaders, name = 'ws', timeoutMs = 3000) {
    return new Promise<WsConnection>((resolve, reject) => {
      const ws = new WebSocket(wsUrl(baseUrl), { headers } as unknown as string[]);
      const conn = new WsConnection(name, ws);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error(`${name}: WebSocket did not open within ${timeoutMs} ms`));
      }, timeoutMs);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve(conn);
      });
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error(`${name}: WebSocket failed to open (${wsUrl(baseUrl)})`));
      });
    });
  }

  get open(): boolean {
    return !this.isClosed;
  }
  get closeEvent() {
    return this.closeInfo;
  }

  /** Called for every message received from now on. */
  onMessage(listener: (m: Received) => void): void {
    this.listeners.push(listener);
  }

  send(msg: ClientMessage): void {
    this.ws.send(JSON.stringify(msg));
  }

  close(code = 1000): void {
    if (!this.isClosed) this.ws.close(code);
  }

  /** Sends `client:subscribe`, then a ping, and waits for its pong: the subscription is active. */
  async subscribe(scope: 'all' | { deviceIds: string[] } = 'all', timeoutMs = 2000) {
    this.send({ type: 'client:subscribe', data: { scope } });
    await this.ping(timeoutMs);
  }

  /** Ping/pong round trip; resolves with the pong. Messages are handled in order per connection. */
  async ping(timeoutMs = 2000): Promise<Received> {
    const nonce = randomBytes(6).toString('hex');
    const from = this.received.length;
    this.send({ type: 'client:ping', data: { nonce } });
    return this.waitFor(
      (m) => m.type === 'pong' && (m.data as { nonce?: string }).nonce === nonce,
      `pong ${nonce}`,
      timeoutMs,
      from,
    );
  }

  /** The first message at index >= `from` that matches, now or within `timeoutMs`. */
  waitFor(
    pred: (m: Received) => boolean,
    what: string,
    timeoutMs = 1000,
    from = 0,
  ): Promise<Received> {
    const hit = this.received.slice(from).find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const w: Waiter = { pred, from, resolve: () => undefined };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((x) => x !== w);
        const seen = this.received
          .slice(from)
          .map((m) => `${m.seq}:${m.type}`)
          .join(', ');
        reject(
          new Error(
            `${this.name}: no ${what} within ${timeoutMs} ms (received: ${seen || 'nothing'}` +
              `${this.isClosed ? `; closed ${this.closeInfo?.code}` : ''})`,
          ),
        );
      }, timeoutMs);
      w.resolve = (m) => {
        clearTimeout(timer);
        resolve(m);
      };
      this.waiters.push(w);
    });
  }

  /** Waits for `server:hello` and checks it. */
  async hello(timeoutMs = 2000) {
    const m = await this.waitFor((x) => x.type === 'server:hello', 'server:hello', timeoutMs);
    if (m.seq !== 1) this.errors.push(`server:hello has seq ${m.seq}, expected 1`);
    const d = m.data as { protocolVersion: number; heartbeatMs: number };
    if (d.protocolVersion !== PROTOCOL_VERSION)
      this.errors.push(`protocolVersion ${d.protocolVersion}, expected ${PROTOCOL_VERSION}`);
    return { bootId: m.bootId, heartbeatMs: d.heartbeatMs, at: m.at };
  }

  private handle(raw: unknown) {
    const at = performance.now();
    let json: unknown;
    try {
      json = JSON.parse(String(raw));
    } catch {
      this.errors.push(`non-JSON frame: ${String(raw).slice(0, 80)}`);
      return;
    }
    const env = json as Partial<Received> & { type?: unknown };
    if (
      typeof env.type !== 'string' ||
      typeof env.seq !== 'number' ||
      typeof env.bootId !== 'string'
    ) {
      this.errors.push(`frame without envelope: ${String(raw).slice(0, 120)}`);
      return;
    }
    const known = KNOWN.has(env.type);
    if (known) {
      const p = ServerMessage.safeParse(json);
      if (!p.success)
        this.errors.push(`${env.type} seq ${env.seq} violates the contract: ${p.error.message}`);
    }
    const prev = this.received.at(-1);
    const expected = prev ? prev.seq + 1 : 1;
    if (env.seq !== expected)
      this.errors.push(`seq ${env.seq} after ${prev?.seq ?? 'start'} (expected ${expected})`);
    if (prev && prev.bootId !== env.bootId)
      this.errors.push(`bootId changed on one connection: ${prev.bootId} -> ${env.bootId}`);
    const m: Received = {
      type: env.type,
      seq: env.seq,
      bootId: env.bootId,
      data: (json as { data?: unknown }).data,
      at,
      known,
    };
    const index = this.received.push(m) - 1;
    for (const w of [...this.waiters]) {
      if (index >= w.from && w.pred(m)) {
        this.waiters = this.waiters.filter((x) => x !== w);
        w.resolve(m);
      }
    }
    for (const l of this.listeners) l(m);
  }
}

/** A device as the mirror holds it (ADR-0004 addendum CCR-WEB-001-1: per field group). */
export interface MirrorDevice {
  state?: DeviceState;
  stateVersion: number;
  status?: string;
  statusVersion: number;
}

export interface MirrorOptions {
  name?: string;
  /** Reconnect backoff: first delay and cap (ms). ADR-0004: 500 / 30 000; tests use less. */
  backoffMs?: [number, number];
  /** Builds the upgrade headers for each attempt (sessions survive restarts). */
  headers: () => WsHeaders;
}

/** Mirror events, in order, for assertions. */
export type MirrorEvent =
  | { kind: 'connected'; bootId: string; at: number }
  | { kind: 'cache-cleared'; oldBootId: string; newBootId: string; at: number }
  | { kind: 'synced'; bootId: string; devices: number; at: number }
  | { kind: 'closed'; code: number; at: number }
  | { kind: 'connect-failed'; error: string; at: number };

export class RealtimeMirror {
  readonly devices = new Map<string, MirrorDevice>();
  readonly events: MirrorEvent[] = [];
  readonly connections: WsConnection[] = [];
  bootId: string | undefined;
  private stopped = false;
  private loop: Promise<void> | undefined;
  private listeners: Array<() => void> = [];

  constructor(
    private readonly client: HubClient,
    private readonly opts: MirrorOptions,
  ) {}

  get current(): WsConnection | undefined {
    return this.connections.at(-1);
  }
  get syncs(): number {
    return this.events.filter((e) => e.kind === 'synced').length;
  }
  /** Every error from every connection, prefixed with its index. */
  get errors(): string[] {
    return this.connections.flatMap((c, i) => c.errors.map((e) => `#${i + 1} ${e}`));
  }

  /** Starts the connect loop; resolves after the first full sync. */
  async start(timeoutMs = 5000): Promise<void> {
    this.loop = this.run();
    await this.until(() => this.syncs >= 1, 'first sync', timeoutMs);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.current?.close();
    this.notify();
    await this.loop;
  }

  /** Resolves once `cond()` holds (re-checked after every mirror change). */
  until(cond: () => boolean, what: string, timeoutMs: number): Promise<void> {
    if (cond()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const check = () => {
        if (!cond()) return;
        clearTimeout(timer);
        this.listeners = this.listeners.filter((l) => l !== check);
        resolve();
      };
      const timer = setTimeout(() => {
        this.listeners = this.listeners.filter((l) => l !== check);
        reject(
          new Error(
            `${this.opts.name ?? 'mirror'}: ${what} not reached within ${timeoutMs} ms; events ${JSON.stringify(this.events.map((e) => e.kind))}`,
          ),
        );
      }, timeoutMs);
      this.listeners.push(check);
    });
  }

  private notify() {
    for (const l of [...this.listeners]) l();
  }
  private push(e: MirrorEvent) {
    this.events.push(e);
    this.notify();
  }

  private async run(): Promise<void> {
    const [first, cap] = this.opts.backoffMs ?? [500, 30_000];
    let delay = first;
    while (!this.stopped) {
      try {
        await this.session();
        delay = first; // a session that synced resets the backoff
      } catch (e) {
        this.push({ kind: 'connect-failed', error: (e as Error).message, at: performance.now() });
      }
      if (this.stopped) break;
      const jitter = delay * (0.8 + 0.4 * Math.random());
      await new Promise((r) => setTimeout(r, jitter));
      delay = Math.min(delay * 2, cap);
    }
  }

  /** One connection: hello → (cache drop) → subscribe → snapshot → events until it closes. */
  private async session(): Promise<void> {
    const conn = await WsConnection.open(
      this.client.baseUrl,
      this.opts.headers(),
      `${this.opts.name ?? 'mirror'}#${this.connections.length + 1}`,
    );
    this.connections.push(conn);
    let applied = 0;
    const drain = () => {
      for (; applied < conn.received.length; applied++) this.apply(conn.received[applied]!);
    };
    const hello = await conn.hello();
    this.push({ kind: 'connected', bootId: hello.bootId, at: performance.now() });
    if (this.bootId !== undefined && this.bootId !== hello.bootId) {
      this.devices.clear();
      this.push({
        kind: 'cache-cleared',
        oldBootId: this.bootId,
        newBootId: hello.bootId,
        at: performance.now(),
      });
    }
    this.bootId = hello.bootId;
    await conn.subscribe('all');
    const snap = await this.client.get('/devices?include=state', DeviceListResponse);
    drain();
    for (const d of snap.items) {
      if (d.state) this.applyState(d.state);
      if (d.state) this.applyStatus(d.id, d.status, d.state.version);
    }
    this.push({
      kind: 'synced',
      bootId: hello.bootId,
      devices: snap.items.length,
      at: performance.now(),
    });
    // Apply events as they arrive until the socket closes.
    conn.onMessage(() => {
      drain();
      this.notify();
    });
    const c = await conn.closed;
    this.push({ kind: 'closed', code: c.code, at: performance.now() });
  }

  private apply(m: Received) {
    if (m.type === 'device:updated') this.applyState((m.data as { state: DeviceState }).state);
    else if (m.type === 'device:status') {
      const d = m.data as { deviceId: string; status: string; version: number };
      this.applyStatus(d.deviceId, d.status, d.version);
    } else if (m.type === 'device:deleted') {
      this.devices.delete((m.data as { deviceId: string }).deviceId);
    }
  }
  private entry(id: string): MirrorDevice {
    let d = this.devices.get(id);
    if (!d) this.devices.set(id, (d = { stateVersion: -1, statusVersion: -1 }));
    return d;
  }
  private applyState(s: DeviceState) {
    const d = this.entry(s.deviceId);
    if (s.version > d.stateVersion) {
      d.state = s;
      d.stateVersion = s.version;
    }
  }
  private applyStatus(id: string, status: string, version: number) {
    const d = this.entry(id);
    if (version > d.statusVersion) {
      d.status = status;
      d.statusVersion = version;
    }
  }
}
