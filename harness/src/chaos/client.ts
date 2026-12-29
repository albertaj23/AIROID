/**
 * A resilient realtime client for the chaos suite (TST-001; ADR-0004, API_GUIDE "Heartbeat").
 *
 * Unlike the smoke test's `RealtimeMirror` it defends itself the way a real client must on a bad
 * network:
 *  - a client-side heartbeat: `client:ping` every `heartbeatMs` (from `server:hello`), and a
 *    watchdog that declares the connection dead after 2 × `heartbeatMs` without any frame. That is
 *    the only way to notice a half-open (stalled) connection, which never closes on its own;
 *  - every REST call and the subscribe barrier have timeouts, so a stalled proxy can't hang it;
 *  - a `seq` gap on a connection triggers a resync (ADR-0004 step 6).
 *
 * The rest is the ADR-0004 algorithm: back off (with jitter) → hello → drop the cache when the
 * bootId changed → subscribe (ping barrier) → snapshot `GET /devices?include=state` → merge per
 * field group by version. Every merge decision is recorded (`applied`, `staleIgnored`) so a test
 * can prove that no stale version was ever applied.
 */
import { API_PREFIX, DeviceListResponse, type DeviceState } from '@nexus/contracts';
import { WsConnection, type Received } from '../ws.js';

export interface ChaosClientOptions {
  name?: string;
  /** Hub (or proxy) base URL, e.g. `http://127.0.0.1:4123`. */
  baseUrl: string;
  /** Bearer token (android-style session). */
  token: string;
  /** Reconnect backoff: first delay and cap (ms). ADR-0004 uses 500 / 30 000; tests use less. */
  backoffMs?: [number, number];
  /** Overrides the heartbeat interval announced in `server:hello`. */
  heartbeatMs?: number;
  /** Limit for the WS open, hello, subscribe barrier and each REST call. Default 2000 ms. */
  requestTimeoutMs?: number;
}

export interface HeldDevice {
  state?: DeviceState;
  stateVersion: number;
  status?: string;
  statusVersion: number;
}

export type ChaosEvent =
  | { kind: 'connected'; conn: number; bootId: string; at: number }
  | { kind: 'cache-cleared'; oldBootId: string; newBootId: string; at: number }
  | { kind: 'synced'; conn: number; bootId: string; devices: number; at: number }
  | { kind: 'closed'; conn: number; code: number; at: number }
  | { kind: 'heartbeat-timeout'; conn: number; silentMs: number; at: number }
  | { kind: 'gap'; conn: number; seq: number; expected: number; at: number }
  | { kind: 'connect-failed'; error: string; at: number };

export interface Applied {
  deviceId: string;
  group: 'state' | 'status';
  version: number;
  source: 'event' | 'snapshot';
  /** Cache generation: +1 each time the cache is dropped for a new bootId. */
  epoch: number;
  reported?: DeviceState['reported'];
}

export class ChaosClient {
  readonly devices = new Map<string, HeldDevice>();
  readonly events: ChaosEvent[] = [];
  readonly applied: Applied[] = [];
  readonly staleIgnored: Array<Omit<Applied, 'epoch'> & { held: number }> = [];
  readonly connections: WsConnection[] = [];
  bootId: string | undefined;
  private epoch = 0;
  private stopped = false;
  private loop: Promise<void> | undefined;
  private listeners: Array<() => void> = [];
  private wake: (() => void) | undefined;

  constructor(private readonly opts: ChaosClientOptions) {}

  get name(): string {
    return this.opts.name ?? 'chaos';
  }
  get current(): WsConnection | undefined {
    return this.connections.at(-1);
  }
  count(kind: ChaosEvent['kind']): number {
    return this.events.filter((e) => e.kind === kind).length;
  }
  /** Contract violations on any connection. Seq gaps are reported as `gap` events instead. */
  get contractErrors(): string[] {
    return this.connections.flatMap((c, i) =>
      c.errors.filter((e) => !e.startsWith('seq ')).map((e) => `#${i + 1} ${e}`),
    );
  }

  /** Starts the connect loop; resolves after the first full sync. */
  async start(timeoutMs = 5000): Promise<void> {
    this.loop = this.run();
    await this.until(() => this.count('synced') >= 1, 'first sync', timeoutMs);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.wake?.();
    this.current?.close();
    this.notify();
    await this.loop;
  }

  /** Resolves once `cond()` holds (re-checked after every client change). */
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
            `${this.name}: ${what} not reached within ${timeoutMs} ms; events ${JSON.stringify(
              this.events.map((e) => e.kind),
            )}`,
          ),
        );
      }, timeoutMs);
      this.listeners.push(check);
    });
  }

  /** Resolves true on the client's next change (event, merge), false after `timeoutMs`. */
  changed(timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      const l = () => {
        clearTimeout(timer);
        this.listeners = this.listeners.filter((x) => x !== l);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.listeners = this.listeners.filter((x) => x !== l);
        resolve(false);
      }, timeoutMs);
      this.listeners.push(l);
    });
  }

  /** Index to pass to `next` so it only sees later events. */
  mark(): number {
    return this.events.length;
  }

  /** The first event of `kind` at index >= `from`, now or within `timeoutMs`. */
  async next<K extends ChaosEvent['kind']>(
    kind: K,
    from: number,
    timeoutMs: number,
  ): Promise<Extract<ChaosEvent, { kind: K }>> {
    const find = () =>
      this.events.slice(from).find((e): e is Extract<ChaosEvent, { kind: K }> => e.kind === kind);
    await this.until(() => find() !== undefined, `${kind} event`, timeoutMs);
    return find()!;
  }

  // ------------------------------------------------------------------ connection loop

  private async run(): Promise<void> {
    const [first, cap] = this.opts.backoffMs ?? [50, 500];
    let delay = first;
    while (!this.stopped) {
      let synced = false;
      try {
        synced = await this.session();
      } catch (e) {
        this.push({ kind: 'connect-failed', error: (e as Error).message, at: performance.now() });
      }
      if (this.stopped) break;
      if (synced) delay = first; // a session that synced resets the backoff
      // ±20 % jitter (ADR-0004); harness code, so real randomness is fine here.
      const wait = delay * (0.8 + 0.4 * Math.random());
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, wait);
        this.wake = () => {
          clearTimeout(t);
          resolve();
        };
      });
      this.wake = undefined;
      delay = Math.min(delay * 2, cap);
    }
  }

  /** One connection; resolves true if it reached `synced` before it ended. */
  private async session(): Promise<boolean> {
    const limit = this.opts.requestTimeoutMs ?? 2000;
    const index = this.connections.length + 1;
    const conn = await WsConnection.open(
      this.opts.baseUrl,
      { authorization: `Bearer ${this.opts.token}` },
      `${this.name}#${index}`,
      limit,
    );
    this.connections.push(conn);

    let dead: (silentMs: number) => void = () => undefined;
    const died = new Promise<number>((resolve) => (dead = resolve));
    let watchdog: NodeJS.Timeout | undefined;
    let pinger: NodeJS.Timeout | undefined;
    let lastFrame = performance.now();
    let hbMs = this.opts.heartbeatMs ?? 0;
    const arm = (ms: number) => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => dead(performance.now() - lastFrame), ms);
    };
    arm(limit); // hello must arrive in time
    let lastSeq = 0;
    let synced = false;
    let resyncing: Promise<void> | undefined;
    let resyncAgain = false;
    const applyFrom = { i: 0 };
    const drain = () => {
      for (; applyFrom.i < conn.received.length; applyFrom.i++)
        this.apply(conn.received[applyFrom.i]!);
    };
    const resync = (): Promise<void> => {
      if (resyncing) {
        resyncAgain = true;
        return resyncing;
      }
      resyncing = (async () => {
        do {
          resyncAgain = false;
          const snap = await this.snapshot(limit);
          drain();
          for (const d of snap.items) {
            if (!d.state) continue;
            this.applyState(d.state, 'snapshot');
            this.applyStatus(d.id, d.status, d.state.version, 'snapshot');
          }
        } while (resyncAgain);
      })().finally(() => (resyncing = undefined));
      return resyncing;
    };

    let ended = false;
    conn.onMessage((m: Received) => {
      if (ended) return; // an abandoned (half-open) connection that came back: ignore it
      lastFrame = m.at;
      if (hbMs > 0) arm(2 * hbMs);
      if (lastSeq > 0 && m.seq !== lastSeq + 1) {
        this.push({ kind: 'gap', conn: index, seq: m.seq, expected: lastSeq + 1, at: m.at });
        if (synced) void resync().catch(() => conn.close());
      }
      lastSeq = Math.max(lastSeq, m.seq);
      if (synced) {
        drain();
        this.notify();
      }
    });

    const work = (async () => {
      const hello = await conn.hello(limit);
      hbMs = this.opts.heartbeatMs ?? hello.heartbeatMs;
      arm(2 * hbMs);
      pinger = setInterval(() => {
        if (conn.open) conn.send({ type: 'client:ping', data: {} });
      }, hbMs);
      this.push({ kind: 'connected', conn: index, bootId: hello.bootId, at: performance.now() });
      if (this.bootId !== undefined && this.bootId !== hello.bootId) {
        this.devices.clear();
        this.epoch++;
        this.push({
          kind: 'cache-cleared',
          oldBootId: this.bootId,
          newBootId: hello.bootId,
          at: performance.now(),
        });
      }
      this.bootId = hello.bootId;
      await conn.subscribe('all', limit);
      await resync();
      synced = true;
      drain();
      this.push({
        kind: 'synced',
        conn: index,
        bootId: hello.bootId,
        devices: this.devices.size,
        at: performance.now(),
      });
    })();

    try {
      const outcome = await Promise.race([
        work.then(() => 'synced' as const),
        conn.closed.then(() => 'closed' as const),
        died.then(() => 'dead' as const),
      ]);
      if (outcome === 'synced') {
        await Promise.race([conn.closed, died]);
      }
    } catch (e) {
      conn.close(); // hello, subscribe or snapshot failed: give this connection up
      throw e;
    } finally {
      ended = true;
      work.catch(() => undefined);
      clearTimeout(watchdog);
      clearInterval(pinger);
    }
    if (!conn.open) {
      const c = await conn.closed;
      this.push({ kind: 'closed', conn: index, code: c.code, at: performance.now() });
    } else if (!this.stopped) {
      // Silent for 2 heartbeats: half-open. Abandon it (a close handshake would never finish).
      this.push({
        kind: 'heartbeat-timeout',
        conn: index,
        silentMs: performance.now() - lastFrame,
        at: performance.now(),
      });
      conn.close();
    }
    return synced;
  }

  private async snapshot(timeoutMs: number): Promise<DeviceListResponse> {
    const res = await fetch(`${this.opts.baseUrl}${API_PREFIX}/devices?include=state`, {
      headers: { authorization: `Bearer ${this.opts.token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`snapshot: ${res.status}`);
    return DeviceListResponse.parse(await res.json());
  }

  // ------------------------------------------------------------------ merge (CCR-WEB-001-1)

  private apply(m: Received) {
    if (m.type === 'device:updated')
      this.applyState((m.data as { state: DeviceState }).state, 'event');
    else if (m.type === 'device:status') {
      const d = m.data as { deviceId: string; status: string; version: number };
      this.applyStatus(d.deviceId, d.status, d.version, 'event');
    } else if (m.type === 'device:deleted') {
      this.devices.delete((m.data as { deviceId: string }).deviceId);
    }
  }
  private entry(id: string): HeldDevice {
    let d = this.devices.get(id);
    if (!d) this.devices.set(id, (d = { stateVersion: -1, statusVersion: -1 }));
    return d;
  }
  private applyState(s: DeviceState, source: Applied['source']) {
    const d = this.entry(s.deviceId);
    const rec = { deviceId: s.deviceId, group: 'state' as const, version: s.version, source };
    if (s.version > d.stateVersion) {
      d.state = s;
      d.stateVersion = s.version;
      this.applied.push({ ...rec, epoch: this.epoch, reported: s.reported });
    } else if (s.version < d.stateVersion) {
      this.staleIgnored.push({ ...rec, held: d.stateVersion });
    }
  }
  private applyStatus(id: string, status: string, version: number, source: Applied['source']) {
    const d = this.entry(id);
    const rec = { deviceId: id, group: 'status' as const, version, source };
    if (version > d.statusVersion) {
      d.status = status;
      d.statusVersion = version;
      this.applied.push({ ...rec, epoch: this.epoch });
    } else if (version < d.statusVersion) {
      this.staleIgnored.push({ ...rec, held: d.statusVersion });
    }
  }

  private notify() {
    for (const l of [...this.listeners]) l();
  }
  private push(e: ChaosEvent) {
    this.events.push(e);
    this.notify();
  }
}

/**
 * Checks the merge log: within one cache epoch, each device's versions only went up per field
 * group (a stale value was never applied). Returns the violations (empty when sound).
 */
export function monotonicViolations(applied: Applied[]): string[] {
  const last = new Map<string, number>();
  const out: string[] = [];
  for (const a of applied) {
    const key = `${a.epoch}|${a.deviceId}|${a.group}`;
    const prev = last.get(key);
    if (prev !== undefined && a.version <= prev)
      out.push(`${a.deviceId} ${a.group}: applied v${a.version} after v${prev} (${a.source})`);
    last.set(key, a.version);
  }
  return out;
}
