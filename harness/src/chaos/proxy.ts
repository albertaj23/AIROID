/**
 * TCP fault proxy for the chaos suite (TST-001, G10; NFR-REL-02/03).
 *
 * Sits between a client and a hub on loopback and forwards bytes both ways. Tests switch faults
 * on and off, for every connection or for one:
 *
 *   pass()        forward normally (also clears stall, cuts, latency and refusal)
 *   stall()       half-open: keep both sockets open, read and DISCARD everything in both
 *                 directions. A close from either side is recorded but not passed on, so the other
 *                 peer never learns (a dead NAT entry, a Wi-Fi radio that went away)
 *   drop()        close gracefully (FIN) on both sides
 *   reset()       abort with a TCP RST on both sides
 *   latency(ms)   delay every chunk by `ms`, order kept
 *   cut(dir)      discard one direction only: 'up' (client → hub) or 'down' (hub → client),
 *                 including its close: a request whose response is lost just times out
 *   refuse()      proxy-wide: new connections are reset at once (the hub is unreachable)
 *   down() / up() proxy-wide Wi-Fi flap helpers: refuse + reset everything / pass()
 *
 * Proxy-wide calls apply to every live connection AND become the policy for new ones. Each
 * `ProxyConnection` has the same per-connection controls, and is classified from its first bytes
 * as `websocket` (an HTTP upgrade to websocket) or `http`, so a test can stall only the socket.
 *
 * Everything observable is an event in `events` (accept, connected, sniffed, closes, faults);
 * `waitFor` resolves on a matching event with a timeout, so tests never sleep. Backpressure is not
 * modelled (test traffic is small); latency uses one timer per direction, not per chunk.
 */
import net from 'node:net';

export type Direction = 'up' | 'down';
export type ConnectionKind = 'unknown' | 'http' | 'websocket';

export type ProxyEventKind =
  | 'accept'
  | 'refused'
  | 'connected'
  | 'upstream-failed'
  | 'sniffed'
  | 'client-closed'
  | 'upstream-closed'
  | 'stall'
  | 'pass'
  | 'drop'
  | 'reset'
  | 'cut'
  | 'latency';

export interface ProxyEvent {
  kind: ProxyEventKind;
  /** Connection id (0 for proxy-wide events). */
  conn: number;
  /** performance.now() when it happened. */
  at: number;
  detail?: string;
}

export interface Target {
  host: string;
  port: number;
}

interface Policy {
  stalled: boolean;
  cut: Set<Direction>;
  latencyMs: number;
}

/** Aborts a socket with a TCP RST (no-op once destroyed). */
function rst(s: net.Socket) {
  if (s.destroyed) return;
  try {
    s.resetAndDestroy();
  } catch {
    s.destroy();
  }
}

/** Delays chunks by a fixed latency, in order, with at most one timer pending. */
class DelayLine {
  private queue: Array<{ due: number; data: Buffer }> = [];
  private timer: NodeJS.Timeout | undefined;
  constructor(private readonly deliver: (data: Buffer) => void) {}

  push(data: Buffer, latencyMs: number) {
    if (latencyMs <= 0 && this.queue.length === 0) return this.deliver(data);
    const due = Math.max(performance.now() + latencyMs, this.queue.at(-1)?.due ?? 0);
    this.queue.push({ due, data });
    this.arm();
  }
  clear() {
    this.queue = [];
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }
  private arm() {
    if (this.timer || this.queue.length === 0) return;
    const wait = Math.max(0, this.queue[0]!.due - performance.now());
    this.timer = setTimeout(() => {
      this.timer = undefined;
      const now = performance.now();
      while (this.queue.length && this.queue[0]!.due <= now) this.deliver(this.queue.shift()!.data);
      this.arm();
    }, wait);
  }
}

export class ProxyConnection {
  kind: ConnectionKind = 'unknown';
  /** Request line of the first request (e.g. `GET /api/v1/ws HTTP/1.1`), once sniffed. */
  requestLine: string | undefined;
  readonly forwarded = { up: 0, down: 0 };
  readonly discarded = { up: 0, down: 0 };
  clientOpen = true;
  upstreamOpen = false;
  private stalled: boolean;
  private readonly cuts: Set<Direction>;
  private latencyMs: number;
  private pendingUp: Buffer[] = [];
  private readonly lines: Record<Direction, DelayLine>;
  private upstreamClosedWhileStalled = false;
  private upstreamGone = false;

  constructor(
    readonly id: number,
    private readonly client: net.Socket,
    private readonly upstream: net.Socket,
    policy: Policy,
    private readonly emit: (kind: ProxyEventKind, conn: number, detail?: string) => void,
    private readonly onGone: (c: ProxyConnection) => void,
  ) {
    this.stalled = policy.stalled;
    this.cuts = new Set(policy.cut);
    this.latencyMs = policy.latencyMs;
    this.lines = {
      up: new DelayLine((d) => this.write(upstream, d, 'up')),
      down: new DelayLine((d) => this.write(client, d, 'down')),
    };

    client.on('data', (d: Buffer) => {
      if (this.kind === 'unknown') this.sniff(d);
      if (!this.upstreamOpen && !this.upstreamGone) this.pendingUp.push(d);
      else this.forward('up', d);
    });
    upstream.on('connect', () => {
      this.upstreamOpen = true;
      emit('connected', id);
      for (const d of this.pendingUp.splice(0)) this.forward('up', d);
    });
    upstream.on('data', (d: Buffer) => this.forward('down', d));

    client.on('error', () => undefined); // reported through 'close'
    upstream.on('error', (e: NodeJS.ErrnoException) => {
      if (!this.upstreamOpen) {
        emit('upstream-failed', id, e.code ?? e.message);
        rst(this.client); // like a refused connection
      }
    });
    client.on('close', (hadError) => {
      const wasOpen = this.clientOpen;
      this.clientOpen = false;
      if (wasOpen) emit('client-closed', id, hadError ? 'error' : 'fin');
      if (!this.stalled && !this.cuts.has('up')) this.endOrReset(upstream, hadError);
      this.maybeGone();
    });
    upstream.on('close', (hadError) => {
      const wasOpen = this.upstreamOpen;
      this.upstreamOpen = false;
      this.upstreamGone = true;
      if (wasOpen) emit('upstream-closed', id, hadError ? 'error' : 'fin');
      if (this.stalled || this.cuts.has('down')) this.upstreamClosedWhileStalled = true;
      else this.endOrReset(client, hadError);
      this.maybeGone();
    });
  }

  get isWebSocket(): boolean {
    return this.kind === 'websocket';
  }
  get isStalled(): boolean {
    return this.stalled;
  }
  get open(): boolean {
    return this.clientOpen || this.upstreamOpen;
  }

  /** Half-open: discard both directions, pass on no closes. */
  stall(): this {
    this.stalled = true;
    this.lines.up.clear();
    this.lines.down.clear();
    this.emit('stall', this.id);
    return this;
  }

  /** Back to normal forwarding. A side that closed while stalled is now closed on the other. */
  pass(): this {
    this.stalled = false;
    this.cuts.clear();
    this.latencyMs = 0;
    this.emit('pass', this.id);
    if (this.upstreamClosedWhileStalled || (!this.upstreamOpen && this.upstreamGone)) {
      this.client.destroySoon();
    } else if (!this.clientOpen) {
      this.upstream.destroySoon();
    }
    return this;
  }

  /** Graceful close (FIN) on both sides. */
  drop(): this {
    this.emit('drop', this.id);
    this.stalled = false;
    this.client.destroySoon();
    this.upstream.destroySoon();
    return this;
  }

  /** Abort with RST on both sides. */
  reset(): this {
    this.emit('reset', this.id);
    this.stalled = false;
    rst(this.client);
    rst(this.upstream);
    return this;
  }

  /** Discards one direction from now on (until pass()). */
  cut(direction: Direction): this {
    this.cuts.add(direction);
    this.emit('cut', this.id, direction);
    return this;
  }

  latency(ms: number): this {
    this.latencyMs = ms;
    this.emit('latency', this.id, String(ms));
    return this;
  }

  private forward(dir: Direction, d: Buffer) {
    if (this.stalled || this.cuts.has(dir)) {
      this.discarded[dir] += d.length;
      return;
    }
    this.lines[dir].push(d, this.latencyMs);
  }

  private write(to: net.Socket, d: Buffer, dir: Direction) {
    if (this.stalled || this.cuts.has(dir) || to.destroyed || !to.writable) {
      this.discarded[dir] += d.length;
      return;
    }
    this.forwarded[dir] += d.length;
    to.write(d);
  }

  private endOrReset(s: net.Socket, hadError: boolean) {
    if (s.destroyed) return;
    if (hadError) rst(s);
    else s.destroySoon();
  }

  private sniff(d: Buffer) {
    const head = d.subarray(0, 4096).toString('latin1');
    const line = head.split('\r\n', 1)[0] ?? '';
    this.requestLine = line;
    this.kind =
      /^GET \S+ HTTP\/1\.1$/.test(line) && /\r\nupgrade:\s*websocket\s*\r\n/i.test(head)
        ? 'websocket'
        : 'http';
    this.emit('sniffed', this.id, `${this.kind} ${line}`);
  }

  private maybeGone() {
    if (!this.clientOpen && !this.upstreamOpen) {
      this.lines.up.clear();
      this.lines.down.clear();
      this.onGone(this);
    }
  }
}

export interface FaultProxyOptions {
  /** Listen port; default a free one. */
  port?: number;
}

export class FaultProxy {
  readonly events: ProxyEvent[] = [];
  /** Live connections (both sides not yet closed), oldest first. */
  readonly connections: ProxyConnection[] = [];
  /** Every connection ever accepted. */
  readonly history: ProxyConnection[] = [];
  private readonly policy: Policy = { stalled: false, cut: new Set(), latencyMs: 0 };
  private refusing = false;
  private nextId = 1;
  private sniffHooks: Array<(c: ProxyConnection) => void> = [];
  private listeners: Array<() => void> = [];
  private closed = false;

  private constructor(
    private readonly server: net.Server,
    readonly target: Target,
    readonly port: number,
  ) {}

  /** Starts a proxy on 127.0.0.1 that forwards to `target`. */
  static async start(target: Target, opts: FaultProxyOptions = {}): Promise<FaultProxy> {
    const ref: { proxy?: FaultProxy } = {};
    const server = net.createServer({ noDelay: true }, (client) => ref.proxy?.accept(client));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(opts.port ?? 0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('proxy has no address');
    ref.proxy = new FaultProxy(server, target, addr.port);
    return ref.proxy;
  }

  /** Same as `start`, from a hub URL like `http://127.0.0.1:4123`. */
  static forUrl(url: string, opts: FaultProxyOptions = {}): Promise<FaultProxy> {
    const u = new URL(url);
    return FaultProxy.start({ host: u.hostname, port: Number(u.port) }, opts);
  }

  /** `http://127.0.0.1:<port>`: give this to the client instead of the hub URL. */
  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  websockets(): ProxyConnection[] {
    return this.connections.filter((c) => c.isWebSocket);
  }

  pass(): this {
    this.refusing = false;
    this.policy.stalled = false;
    this.policy.cut.clear();
    this.policy.latencyMs = 0;
    this.record('pass', 0);
    for (const c of [...this.connections]) c.pass();
    return this;
  }
  stall(): this {
    this.policy.stalled = true;
    this.record('stall', 0);
    for (const c of [...this.connections]) c.stall();
    return this;
  }
  drop(): this {
    this.record('drop', 0);
    for (const c of [...this.connections]) c.drop();
    return this;
  }
  reset(): this {
    this.record('reset', 0);
    for (const c of [...this.connections]) c.reset();
    return this;
  }
  cut(direction: Direction): this {
    this.policy.cut.add(direction);
    this.record('cut', 0, direction);
    for (const c of [...this.connections]) c.cut(direction);
    return this;
  }
  latency(ms: number): this {
    this.policy.latencyMs = ms;
    this.record('latency', 0, String(ms));
    for (const c of [...this.connections]) c.latency(ms);
    return this;
  }
  /** New connections are reset at accept (`on = false` accepts again). */
  refuse(on = true): this {
    this.refusing = on;
    return this;
  }
  /** Network gone: refuse new connections and reset every live one. */
  down(): this {
    this.refuse(true);
    return this.reset();
  }
  /** Network back: forward normally again. */
  up(): this {
    return this.pass();
  }

  /**
   * Calls `hook` for every connection once it is classified (first bytes seen, before they are
   * forwarded), so a test can aim a fault at one kind, e.g. delay only REST connections.
   */
  onClassified(hook: (c: ProxyConnection) => void): this {
    this.sniffHooks.push(hook);
    return this;
  }

  /** Index to pass as `from` so `waitFor` only sees later events. */
  mark(): number {
    return this.events.length;
  }

  /** Resolves with the first event at index >= `from` that matches, within `timeoutMs`. */
  waitFor(
    pred: (e: ProxyEvent) => boolean,
    what: string,
    timeoutMs = 2000,
    from = 0,
  ): Promise<ProxyEvent> {
    const find = () => this.events.slice(from).find(pred);
    const hit = find();
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const check = () => {
        const e = find();
        if (!e) return;
        clearTimeout(timer);
        this.listeners = this.listeners.filter((l) => l !== check);
        resolve(e);
      };
      const timer = setTimeout(() => {
        this.listeners = this.listeners.filter((l) => l !== check);
        const seen = this.events
          .slice(from)
          .map((e) => `${e.conn}:${e.kind}`)
          .join(', ');
        reject(new Error(`proxy: no ${what} within ${timeoutMs} ms (events: ${seen || 'none'})`));
      }, timeoutMs);
      this.listeners.push(check);
    });
  }

  /** Waits for the next connection classified as `kind`, from event index `from`. */
  async nextConnection(kind: ConnectionKind, timeoutMs = 2000, from = 0) {
    const e = await this.waitFor(
      (x) => x.kind === 'sniffed' && x.detail?.startsWith(`${kind} `) === true,
      `${kind} connection`,
      timeoutMs,
      from,
    );
    return this.history.find((c) => c.id === e.conn)!;
  }

  /** Stops listening and destroys every connection. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    for (const c of [...this.connections]) c.reset();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private accept(client: net.Socket) {
    const id = this.nextId++;
    client.setNoDelay(true);
    if (this.refusing || this.closed) {
      this.record('refused', id);
      client.on('error', () => undefined);
      rst(client);
      return;
    }
    this.record('accept', id);
    const upstream = net.connect({ host: this.target.host, port: this.target.port, noDelay: true });
    const conn = new ProxyConnection(
      id,
      client,
      upstream,
      this.policy,
      (kind, connId, detail) => {
        if (kind === 'sniffed') for (const h of this.sniffHooks) h(conn);
        this.record(kind, connId, detail);
      },
      (c) => {
        const i = this.connections.indexOf(c);
        if (i >= 0) this.connections.splice(i, 1);
      },
    );
    this.connections.push(conn);
    this.history.push(conn);
  }

  private record(kind: ProxyEventKind, conn: number, detail?: string) {
    this.events.push({ kind, conn, at: performance.now(), ...(detail ? { detail } : {}) });
    for (const l of [...this.listeners]) l();
  }
}
