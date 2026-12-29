import { ServerMessage, WS_CLOSE, type ClientMessage } from '@nexus/contracts';
import { isApiError } from '../api/errors';
import { tolerantParse } from '../api/tolerant';
import type { HubConnection } from '../store/deviceStore';
import { backoffDelay } from './backoff';

/** The subset of the browser WebSocket the client uses (a fake implements it in tests). */
export interface WebSocketLike {
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}
export type WebSocketCtor = new (url: string) => WebSocketLike;

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** Network and visibility signals (window/document in the browser). */
export interface RealtimeEnv {
  isOnline(): boolean;
  onOnline(cb: () => void): () => void;
  onOffline(cb: () => void): () => void;
  onVisible(cb: () => void): () => void;
}

/** Where the client delivers data. The app wires it to the DeviceStore and the API snapshot. */
export interface RealtimeSink {
  /** A different server bootId was seen: drop every cached value. */
  reset(): void;
  /** A parsed, known server message (never server:hello). */
  handle(msg: ServerMessage): void;
  /** Fetch GET /devices?include=state (and groups) and merge it. Rejects on failure. */
  snapshot(): Promise<void>;
}

export interface RealtimeOptions {
  url: string;
  sink: RealtimeSink;
  WebSocket?: WebSocketCtor;
  timers?: Timers;
  /** Random source in [0, 1) for backoff jitter. */
  random?: () => number;
  env?: RealtimeEnv;
  onStatus?: (status: HubConnection) => void;
  /**
   * The server refused the session: `closed` is a close 4001 (signed out, revoked, password
   * changed), `http` a 401 on the snapshot.
   */
  onUnauthenticated?: (why: UnauthenticatedReason) => void;
  /** A reconnect is scheduled: the 1-based attempt number and the wait before it. */
  onRetry?: (info: RetryInfo) => void;
  /** A snapshot was applied after subscribe (ADR-0004 steps 4-5); `reason` says why it ran. */
  onSynced?: (reason: SyncReason) => void;
  /** Close and retry when no server:hello arrives this long after open. */
  helloTimeoutMs?: number;
}

const OPEN = 1;

export type UnauthenticatedReason = 'closed' | 'http';
export interface RetryInfo {
  attempt: number;
  delayMs: number;
}
/**
 * Why a snapshot ran: the first sync of a connection (`connect`), a different server bootId
 * (`restart`), a sequence gap (`gap`), or the user's Resync now (`manual`).
 */
export type SyncReason = 'connect' | 'restart' | 'gap' | 'manual';
/** When several reasons pile up before one snapshot lands, the most telling one is reported. */
const REASON_RANK: Record<SyncReason, number> = { connect: 0, manual: 1, gap: 2, restart: 3 };

export const browserEnv: RealtimeEnv = {
  isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
  onOnline(cb) {
    window.addEventListener('online', cb);
    return () => window.removeEventListener('online', cb);
  },
  onOffline(cb) {
    window.addEventListener('offline', cb);
    return () => window.removeEventListener('offline', cb);
  },
  onVisible(cb) {
    const h = () => {
      if (document.visibilityState === 'visible') cb();
    };
    document.addEventListener('visibilitychange', h);
    return () => document.removeEventListener('visibilitychange', h);
  },
};

const defaultTimers: Timers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof globalThis.setTimeout>),
};

/** ws(s)://<host>/api/v1/ws for the page's own origin. */
export function realtimeUrl(loc: { protocol: string; host: string }, path: string): string {
  return `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}${path}`;
}

/**
 * Realtime connection implementing ADR-0004:
 *  open → wait for server:hello → (bootId changed? reset) → client:subscribe → snapshot.
 * Tracks `seq` (a gap triggers a resync) and reconnects with exponential backoff
 * (0.5 s → 30 s, ±20% jitter), immediately when the browser comes online or the page is shown.
 */
export class RealtimeClient {
  private readonly o: Required<
    Omit<RealtimeOptions, 'onStatus' | 'onUnauthenticated' | 'onRetry' | 'onSynced' | 'WebSocket'>
  > & {
    WebSocket: WebSocketCtor;
    onStatus: (s: HubConnection) => void;
    onUnauthenticated: (why: UnauthenticatedReason) => void;
    onRetry: (info: RetryInfo) => void;
    onSynced: (reason: SyncReason) => void;
  };
  private ws: WebSocketLike | null = null;
  private status: HubConnection = 'connecting';
  private running = false;
  private attempt = 0;
  private everOnline = false;
  /** A connection attempt has failed: the indicator says "reconnecting" from now on. */
  private failedAttempt = false;
  private generation = 0;
  private lastSeq = 0;
  private gotHello = false;
  private bootId: string | null = null;
  private heartbeatMs = 15_000;
  private missedBeats = 0;
  private reconnectTimer: unknown = null;
  private helloTimer: unknown = null;
  private heartbeatTimer: unknown = null;
  private inflight: { gen: number; again: boolean } | null = null;
  /** Why the next snapshot runs (reported through onSynced once it lands). */
  private reason: SyncReason = 'connect';
  private unsubs: (() => void)[] = [];

  constructor(opts: RealtimeOptions) {
    this.o = {
      url: opts.url,
      sink: opts.sink,
      WebSocket: opts.WebSocket ?? (globalThis.WebSocket as unknown as WebSocketCtor),
      timers: opts.timers ?? defaultTimers,
      random: opts.random ?? Math.random,
      env: opts.env ?? browserEnv,
      onStatus: opts.onStatus ?? (() => {}),
      onUnauthenticated: opts.onUnauthenticated ?? (() => {}),
      onRetry: opts.onRetry ?? (() => {}),
      onSynced: opts.onSynced ?? (() => {}),
      helloTimeoutMs: opts.helloTimeoutMs ?? 10_000,
    };
  }

  getStatus(): HubConnection {
    return this.status;
  }

  /** The bootId of the server this client last synced with. */
  getBootId(): string | null {
    return this.bootId;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const { env } = this.o;
    this.unsubs = [
      env.onOnline(() => this.reconnectNow()),
      env.onVisible(() => this.reconnectNow()),
      env.onOffline(() => {
        if (!this.ws) this.setStatus('offline');
      }),
    ];
    this.connect();
  }

  stop(): void {
    this.running = false;
    for (const u of this.unsubs) u();
    this.unsubs = [];
    this.clearTimers();
    this.detachSocket(1000, 'client stopped');
  }

  /** Skip the backoff wait (network came back, tab became visible). */
  reconnectNow(): void {
    if (!this.running || this.ws) return;
    this.connect();
  }

  /**
   * "Resync now" (ADR-0008): drop the current socket, or skip the backoff wait, and run the whole
   * handshake again: reconnect → server:hello → client:subscribe → snapshot.
   */
  resyncNow(): void {
    if (!this.running) return;
    this.detachSocket(4000, 'resync');
    this.clearTimers();
    this.inflight = null;
    this.attempt = 0;
    this.bump('manual');
    this.connect();
  }

  // ---- connection lifecycle ----

  private connect(): void {
    this.clearTimer('reconnectTimer');
    const gen = ++this.generation;
    this.lastSeq = 0;
    this.gotHello = false;
    this.missedBeats = 0;
    this.setStatus(this.lostStatus());
    let ws: WebSocketLike;
    try {
      ws = new this.o.WebSocket(this.o.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (gen !== this.generation) return;
      this.helloTimer = this.o.timers.setTimeout(() => {
        this.helloTimer = null;
        if (gen === this.generation) this.dropSocket();
      }, this.o.helloTimeoutMs);
    };
    ws.onmessage = (ev) => {
      if (gen === this.generation) this.onMessage(ev.data);
    };
    ws.onclose = (ev) => {
      if (gen === this.generation) this.onClosed(ev.code);
    };
    ws.onerror = () => {
      /* a close event always follows */
    };
  }

  private onMessage(raw: unknown): void {
    if (typeof raw !== 'string') return;
    let obj: unknown;
    try {
      obj = JSON.parse(raw);
    } catch {
      return;
    }
    if (!obj || typeof obj !== 'object') return;
    this.missedBeats = 0;

    let gap = false;
    const seq = (obj as { seq?: unknown }).seq;
    if (typeof seq === 'number') {
      if (this.lastSeq > 0 && seq > this.lastSeq + 1) gap = true;
      if (seq > this.lastSeq) this.lastSeq = seq;
    }

    // Tolerant like the REST client: a device with an unknown capability type still parses.
    const parsed = tolerantParse(ServerMessage, obj);
    if (!parsed.success) {
      // Unknown type (forward compatibility) or malformed: ignore it, but still honour a gap.
      if (gap && this.gotHello) {
        this.bump('gap');
        this.resync();
      }
      return;
    }
    const msg = parsed.data as ServerMessage;
    if (msg.type === 'server:hello') {
      this.onHello(msg);
      return;
    }
    if (!this.gotHello) return;
    if (msg.bootId !== this.bootId) {
      this.bootId = msg.bootId;
      this.o.sink.reset();
      this.bump('restart');
      this.resync();
      return;
    }
    this.o.sink.handle(msg);
    // ADR-0015: what this session may see changed; only a fresh snapshot tells what is left.
    if (msg.type === 'access.changed') this.resync();
    if (gap) {
      this.bump('gap');
      this.resync();
    }
  }

  private onHello(msg: Extract<ServerMessage, { type: 'server:hello' }>): void {
    this.clearTimer('helloTimer');
    this.gotHello = true;
    if (this.bootId !== null && this.bootId !== msg.bootId) {
      this.o.sink.reset();
      this.bump('restart');
    }
    this.bootId = msg.bootId;
    this.heartbeatMs = msg.data.heartbeatMs;
    this.scheduleHeartbeat();
    // Subscribe first, THEN snapshot: no event can fall between the two (ADR-0004).
    this.send({ type: 'client:subscribe', data: { scope: 'all' } });
    this.resync();
  }

  private resync(): void {
    const gen = this.generation;
    if (this.inflight && this.inflight.gen === gen) {
      this.inflight.again = true;
      return;
    }
    const run = { gen, again: false };
    this.inflight = run;
    this.o.sink.snapshot().then(
      () => {
        if (gen !== this.generation || !this.running) return;
        this.attempt = 0;
        this.everOnline = true;
        const reason = this.reason;
        this.reason = 'connect';
        this.o.onSynced(reason);
        this.setStatus('online');
        this.afterResync(run);
      },
      (err: unknown) => {
        if (this.inflight === run) this.inflight = null;
        if (gen !== this.generation || !this.running) return;
        if (isApiError(err) && err.status === 401) {
          this.unauthenticated('http');
          return;
        }
        this.dropSocket(); // the reconnect repeats hello → subscribe → snapshot
      },
    );
  }

  private afterResync(run: { gen: number; again: boolean }): void {
    if (this.inflight === run) this.inflight = null;
    if (run.again) this.resync();
  }

  private onClosed(code: number): void {
    this.ws = null;
    this.generation++;
    this.clearTimer('helloTimer');
    this.clearTimer('heartbeatTimer');
    if (!this.running) return;
    if (code === WS_CLOSE.unauthenticated) {
      this.unauthenticated('closed');
      return;
    }
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    this.failedAttempt = true;
    this.setStatus(this.lostStatus());
    const delay = backoffDelay(this.attempt, this.o.random);
    this.attempt++;
    this.o.onRetry({ attempt: this.attempt, delayMs: delay });
    this.reconnectTimer = this.o.timers.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.running) this.connect();
    }, delay);
  }

  private unauthenticated(why: UnauthenticatedReason): void {
    this.stop();
    this.setStatus('unauthenticated');
    this.o.onUnauthenticated(why);
  }

  private bump(reason: SyncReason): void {
    if (REASON_RANK[reason] > REASON_RANK[this.reason]) this.reason = reason;
  }

  /** Give up on the current socket without waiting for its close handshake. */
  private dropSocket(): void {
    this.detachSocket(4000, 'resync');
    this.onClosed(1006);
  }

  private detachSocket(code: number, reason: string): void {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    this.generation++;
    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
    try {
      ws.close(code, reason);
    } catch {
      /* already closed */
    }
  }

  private scheduleHeartbeat(): void {
    this.clearTimer('heartbeatTimer');
    const gen = this.generation;
    this.heartbeatTimer = this.o.timers.setTimeout(() => {
      this.heartbeatTimer = null;
      if (gen !== this.generation || !this.ws) return;
      if (this.missedBeats >= 2) {
        this.dropSocket();
        return;
      }
      this.missedBeats++;
      this.send({ type: 'client:ping', data: {} });
      this.scheduleHeartbeat();
    }, this.heartbeatMs);
  }

  private send(msg: ClientMessage): void {
    const ws = this.ws;
    if (ws && ws.readyState === OPEN) ws.send(JSON.stringify(msg));
  }

  private lostStatus(): HubConnection {
    if (!this.o.env.isOnline()) return 'offline';
    // Data may already be on screen from the REST snapshot taken at page load, so a blocked or
    // failed socket reads "reconnecting", not an endless "connecting" (WEB-006 live check).
    return this.everOnline || this.failedAttempt ? 'reconnecting' : 'connecting';
  }

  private setStatus(s: HubConnection): void {
    if (s === this.status) return;
    this.status = s;
    this.o.onStatus(s);
  }

  private clearTimer(name: 'reconnectTimer' | 'helloTimer' | 'heartbeatTimer'): void {
    const h = this[name];
    if (h !== null) this.o.timers.clearTimeout(h);
    this[name] = null;
  }

  private clearTimers(): void {
    this.clearTimer('reconnectTimer');
    this.clearTimer('helloTimer');
    this.clearTimer('heartbeatTimer');
  }
}
