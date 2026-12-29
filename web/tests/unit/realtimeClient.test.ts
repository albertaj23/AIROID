import type { ServerMessage } from '@nexus/contracts';
import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../src/api/errors';
import { backoffDelay } from '../../src/realtime/backoff';
import {
  RealtimeClient,
  realtimeUrl,
  type RealtimeEnv,
  type RealtimeSink,
} from '../../src/realtime/RealtimeClient';
import type { HubConnection } from '../../src/store/deviceStore';
import { BOOT_A, BOOT_B, envelope, hello, stateAt, LIGHT_ID } from '../mocks/factories';
import { FakeWebSocket } from '../mocks/fakeWebSocket';
import { fixture } from '../mocks/fixtures';

class FakeEnv implements RealtimeEnv {
  online = true;
  private l = {
    online: new Set<() => void>(),
    offline: new Set<() => void>(),
    visible: new Set<() => void>(),
  };
  isOnline = () => this.online;
  onOnline = (cb: () => void) => this.add('online', cb);
  onOffline = (cb: () => void) => this.add('offline', cb);
  onVisible = (cb: () => void) => this.add('visible', cb);
  fire(kind: 'online' | 'offline' | 'visible') {
    if (kind === 'online') this.online = true;
    if (kind === 'offline') this.online = false;
    for (const cb of this.l[kind]) cb();
  }
  private add(kind: 'online' | 'offline' | 'visible', cb: () => void) {
    this.l[kind].add(cb);
    return () => this.l[kind].delete(cb);
  }
}

interface Harness {
  client: RealtimeClient;
  env: FakeEnv;
  sink: RealtimeSink & {
    reset: ReturnType<typeof vi.fn>;
    handle: ReturnType<typeof vi.fn>;
    snapshot: ReturnType<typeof vi.fn>;
  };
  statuses: HubConnection[];
  onUnauthenticated: ReturnType<typeof vi.fn>;
  /** For each snapshot call: what the socket had sent at that moment. */
  sentAtSnapshot: string[][];
}

function setup(random = () => 0.5, snapshotImpl?: () => Promise<void>): Harness {
  const env = new FakeEnv();
  const statuses: HubConnection[] = [];
  const sentAtSnapshot: string[][] = [];
  const sink = {
    reset: vi.fn(),
    handle: vi.fn(),
    snapshot: vi.fn(() => {
      sentAtSnapshot.push(FakeWebSocket.last().sentTypes());
      return snapshotImpl ? snapshotImpl() : Promise.resolve();
    }),
  };
  const onUnauthenticated = vi.fn();
  const client = new RealtimeClient({
    url: 'ws://localhost:3000/api/v1/ws',
    sink,
    WebSocket: FakeWebSocket,
    timers: {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    },
    random,
    env,
    onStatus: (s) => statuses.push(s),
    onUnauthenticated,
  });
  return { client, env, sink, statuses, onUnauthenticated, sentAtSnapshot };
}

/** Open the latest socket, send hello and let the snapshot promise settle. */
async function handshake(bootId = BOOT_A) {
  const ws = FakeWebSocket.last();
  ws.open();
  ws.serverSend(hello(1, bootId));
  await vi.advanceTimersByTimeAsync(0);
  return ws;
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeWebSocket.reset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('RealtimeClient (ADR-0004)', () => {
  it('[FR-RT-04] waits for server:hello, sends client:subscribe, THEN fetches the snapshot', async () => {
    const h = setup();
    h.client.start();
    const ws = FakeWebSocket.last();
    expect(ws.url).toBe('ws://localhost:3000/api/v1/ws');
    ws.open();
    expect(ws.sent).toEqual([]); // nothing before hello
    expect(h.sink.snapshot).not.toHaveBeenCalled();
    ws.serverSend(hello());
    expect(ws.sent[0]).toEqual({ type: 'client:subscribe', data: { scope: 'all' } });
    expect(h.sentAtSnapshot).toEqual([['client:subscribe']]);
    expect(h.client.getStatus()).toBe('connecting');
    await vi.advanceTimersByTimeAsync(0);
    expect(h.client.getStatus()).toBe('online');
    expect(h.client.getBootId()).toBe(BOOT_A);
    h.client.stop();
  });

  it('[FR-RT-01] forwards known messages to the sink and ignores unknown or malformed ones', async () => {
    const h = setup();
    h.client.start();
    const ws = await handshake();
    const upd = envelope<'device:updated'>('DeviceUpdatedMessage.brightness', 2, {
      state: stateAt(LIGHT_ID, 8, { power: true, brightness: 80 }),
      changed: ['brightness'],
    });
    ws.serverSend(upd);
    ws.serverSend({
      type: 'device:teleported',
      id: 'x',
      ts: upd.ts,
      seq: 3,
      bootId: BOOT_A,
      data: {},
    });
    ws.serverSend('not json');
    ws.serverSend(42);
    ws.serverSend({ ...upd, seq: 4, data: { nonsense: true } });
    expect(h.sink.handle).toHaveBeenCalledTimes(1);
    expect((h.sink.handle.mock.calls[0]![0] as ServerMessage).type).toBe('device:updated');
    expect(h.sink.snapshot).toHaveBeenCalledTimes(1); // no gap: unknown types still count seq
    h.client.stop();
  });

  it('[FR-RT-04] a seq gap triggers a resync', async () => {
    const h = setup();
    h.client.start();
    const ws = await handshake();
    const status = (seq: number) =>
      envelope<'device:status'>('DeviceStatusMessage.offline', seq, {
        deviceId: LIGHT_ID,
        status: 'online',
        version: 10 + seq,
      });
    ws.serverSend(status(2));
    ws.serverSend(status(3));
    expect(h.sink.snapshot).toHaveBeenCalledTimes(1);
    ws.serverSend(status(5)); // 4 is missing
    expect(h.sink.handle).toHaveBeenCalledTimes(3);
    expect(h.sink.snapshot).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.client.getStatus()).toBe('online');
    h.client.stop();
  });

  it('[FR-RT-04] a gap while a snapshot is in flight queues exactly one more resync', async () => {
    let release!: () => void;
    const h = setup(
      () => 0.5,
      () =>
        new Promise<void>((r) => {
          release = r;
        }),
    );
    h.client.start();
    const ws = FakeWebSocket.last();
    ws.open();
    ws.serverSend(hello(1));
    const st = (seq: number) =>
      envelope<'device:status'>('DeviceStatusMessage.offline', seq, {
        deviceId: LIGHT_ID,
        status: 'online',
        version: seq,
      });
    ws.serverSend(st(3));
    ws.serverSend(st(6));
    expect(h.sink.snapshot).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.sink.snapshot).toHaveBeenCalledTimes(2);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.sink.snapshot).toHaveBeenCalledTimes(2);
    expect(h.client.getStatus()).toBe('online');
    h.client.stop();
  });

  it('[FR-RT-03] reconnects with exponential backoff 0.5 s → 30 s', async () => {
    const h = setup(() => 0.5);
    h.client.start();
    const expected = [500, 1000, 2000, 4000, 8000, 16000, 30000, 30000];
    for (const delay of expected) {
      const count = FakeWebSocket.instances.length;
      FakeWebSocket.last().serverClose(1006);
      // WEB-006: after a failed attempt the indicator says "reconnecting" (data may be shown).
      expect(h.client.getStatus()).toBe('reconnecting');
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(FakeWebSocket.instances.length).toBe(count);
      await vi.advanceTimersByTimeAsync(1);
      expect(FakeWebSocket.instances.length).toBe(count + 1);
    }
    h.client.stop();
  });

  it('[FR-RT-03] backoff resets after a successful sync, and later losses show "reconnecting"', async () => {
    const h = setup(() => 0.5);
    h.client.start();
    FakeWebSocket.last().serverClose(1006);
    await vi.advanceTimersByTimeAsync(500);
    FakeWebSocket.last().serverClose(1006);
    await vi.advanceTimersByTimeAsync(1000);
    await handshake();
    expect(h.client.getStatus()).toBe('online');
    const count = FakeWebSocket.instances.length;
    FakeWebSocket.last().serverClose(1001);
    expect(h.client.getStatus()).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(500);
    expect(FakeWebSocket.instances.length).toBe(count + 1);
    expect(h.statuses).toEqual(['reconnecting', 'online', 'reconnecting']);
    h.client.stop();
  });

  it('[FR-RT-03] jitter stays within ±20% for any attempt and random value', async () => {
    expect(backoffDelay(0, () => 0)).toBe(400);
    expect(backoffDelay(0, () => 0.5)).toBe(500);
    expect(backoffDelay(0, () => 0.999999)).toBe(600);
    expect(backoffDelay(20, () => 0.999999)).toBe(36000);
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 40 }),
        fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
        (attempt, r) => {
          const nominal = Math.min(30000, 500 * 2 ** attempt);
          const d = backoffDelay(attempt, () => r);
          expect(d).toBeGreaterThanOrEqual(Math.floor(nominal * 0.8));
          expect(d).toBeLessThanOrEqual(Math.ceil(nominal * 1.2));
        },
      ),
    );
  });

  it('[FR-RT-03] uses the injected random source for jitter', async () => {
    const h = setup(() => 0);
    h.client.start();
    const count = FakeWebSocket.instances.length;
    FakeWebSocket.last().serverClose(1006);
    await vi.advanceTimersByTimeAsync(399);
    expect(FakeWebSocket.instances.length).toBe(count);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWebSocket.instances.length).toBe(count + 1);
    h.client.stop();
  });

  it('[FR-RT-04] a new bootId on reconnect drops the cache before the resync', async () => {
    const h = setup();
    h.client.start();
    await handshake(BOOT_A);
    expect(h.sink.reset).not.toHaveBeenCalled();
    FakeWebSocket.last().serverClose(1001);
    await vi.advanceTimersByTimeAsync(500);
    // Same server again: no reset.
    await handshake(BOOT_A);
    expect(h.sink.reset).not.toHaveBeenCalled();
    FakeWebSocket.last().serverClose(1001);
    await vi.advanceTimersByTimeAsync(500);
    const ws = FakeWebSocket.last();
    ws.open();
    h.sink.snapshot.mockClear();
    ws.serverSend(hello(1, BOOT_B));
    expect(h.sink.reset).toHaveBeenCalledTimes(1);
    expect(h.sink.reset.mock.invocationCallOrder[0]!).toBeLessThan(
      h.sink.snapshot.mock.invocationCallOrder[0]!,
    );
    expect(h.client.getBootId()).toBe(BOOT_B);
    h.client.stop();
  });

  it('[FR-RT-04] a bootId change in the middle of a connection resets and resyncs', async () => {
    const h = setup();
    h.client.start();
    const ws = await handshake(BOOT_A);
    ws.serverSend(
      envelope<'device:deleted'>('DeviceDeletedMessage.basic', 2, { deviceId: LIGHT_ID }, BOOT_B),
    );
    expect(h.sink.reset).toHaveBeenCalledTimes(1);
    expect(h.sink.handle).not.toHaveBeenCalled();
    expect(h.sink.snapshot).toHaveBeenCalledTimes(2);
    h.client.stop();
  });

  it('[FR-RT-03] ignores messages that arrive before server:hello', () => {
    const h = setup();
    h.client.start();
    const ws = FakeWebSocket.last();
    ws.open();
    ws.serverSend(fixture('DeviceDeletedMessage.basic'));
    expect(h.sink.handle).not.toHaveBeenCalled();
    h.client.stop();
  });

  it('[FR-RT-03] reconnects immediately when the browser comes back online', async () => {
    const h = setup();
    h.client.start();
    await handshake();
    h.env.fire('offline');
    expect(h.client.getStatus()).toBe('online'); // socket still open (the hub may be local)
    const count = FakeWebSocket.instances.length;
    FakeWebSocket.last().serverClose(1006);
    expect(h.client.getStatus()).toBe('offline');
    h.env.fire('online');
    expect(FakeWebSocket.instances.length).toBe(count + 1);
    expect(h.client.getStatus()).toBe('reconnecting');
    // The old backoff timer was cancelled: no extra socket later.
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeWebSocket.instances.length).toBe(count + 1);
    h.client.stop();
  });

  it('[FR-RT-03] shows "offline" while waiting if the browser goes offline', async () => {
    const h = setup();
    h.client.start();
    await handshake();
    FakeWebSocket.last().serverClose(1006);
    expect(h.client.getStatus()).toBe('reconnecting');
    h.env.fire('offline');
    expect(h.client.getStatus()).toBe('offline');
    h.client.stop();
  });

  it('[FR-RT-03] reconnects immediately when the page becomes visible', async () => {
    const h = setup();
    h.client.start();
    await handshake();
    FakeWebSocket.last().serverClose(1006);
    const count = FakeWebSocket.instances.length;
    h.env.fire('visible');
    expect(FakeWebSocket.instances.length).toBe(count + 1);
    // Visible while connected does nothing.
    h.env.fire('visible');
    expect(FakeWebSocket.instances.length).toBe(count + 1);
    h.client.stop();
  });

  it('[FR-AUTH-03] close code 4001 means unauthenticated: no reconnect', async () => {
    const h = setup();
    h.client.start();
    await handshake();
    const count = FakeWebSocket.instances.length;
    FakeWebSocket.last().serverClose(4001);
    expect(h.client.getStatus()).toBe('unauthenticated');
    expect(h.onUnauthenticated).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    h.env.fire('online');
    expect(FakeWebSocket.instances.length).toBe(count);
  });

  it('[FR-AUTH-03] a 401 on the snapshot means unauthenticated', async () => {
    const h = setup(
      () => 0.5,
      () => Promise.reject(new ApiError(401, 'UNAUTHENTICATED', 'expired')),
    );
    h.client.start();
    await handshake();
    expect(h.client.getStatus()).toBe('unauthenticated');
    expect(h.onUnauthenticated).toHaveBeenCalledTimes(1);
  });

  it('[FR-RT-03] a failed snapshot drops the socket and retries the whole handshake', async () => {
    let fail = true;
    const h = setup(
      () => 0.5,
      () => (fail ? Promise.reject(new ApiError(0, 'NETWORK_ERROR', 'down')) : Promise.resolve()),
    );
    h.client.start();
    const first = await handshake();
    expect(first.closedByClient).not.toBeNull();
    expect(h.client.getStatus()).toBe('reconnecting');
    fail = false;
    await vi.advanceTimersByTimeAsync(500);
    await handshake();
    expect(h.client.getStatus()).toBe('online');
    h.client.stop();
  });

  it('[FR-RT-03] gives up on a socket that never says hello', async () => {
    const h = setup();
    h.client.start();
    const ws = FakeWebSocket.last();
    ws.open();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ws.closedByClient).not.toBeNull();
    await vi.advanceTimersByTimeAsync(500);
    expect(FakeWebSocket.instances.length).toBe(2);
    h.client.stop();
  });

  it('[FR-RT-03] heartbeat: pings every heartbeatMs and drops a silent connection', async () => {
    const h = setup();
    h.client.start();
    const ws = FakeWebSocket.last();
    ws.open();
    ws.serverSend(hello(1, BOOT_A, 1000));
    await vi.advanceTimersByTimeAsync(1000);
    expect(ws.sentTypes()).toEqual(['client:subscribe', 'client:ping']);
    ws.serverSend({ ...fixture<object>('PongMessage.basic'), seq: 2, bootId: BOOT_A });
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ws.closedByClient).toBeNull();
    await vi.advanceTimersByTimeAsync(1000); // two pings unanswered
    expect(ws.closedByClient).not.toBeNull();
    expect(h.client.getStatus()).toBe('reconnecting');
    h.client.stop();
  });

  it('[FR-RT-03] stop closes the socket and cancels any reconnect', async () => {
    const h = setup();
    h.client.start();
    h.client.start(); // idempotent
    FakeWebSocket.last().serverClose(1006);
    h.client.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeWebSocket.instances.length).toBe(1);
    h.env.fire('online');
    expect(FakeWebSocket.instances.length).toBe(1);
  });

  it('[FR-RT-03] retries when the WebSocket constructor throws', async () => {
    let n = 0;
    class Throwing extends FakeWebSocket {
      constructor(url: string) {
        super(url);
        if (n++ === 0) throw new Error('blocked');
      }
    }
    const client = new RealtimeClient({
      url: 'ws://x/api/v1/ws',
      sink: { reset() {}, handle() {}, snapshot: () => Promise.resolve() },
      WebSocket: Throwing,
      random: () => 0.5,
      env: new FakeEnv(),
    });
    client.start();
    await vi.advanceTimersByTimeAsync(500);
    expect(n).toBe(2);
    client.stop();
  });

  it('[FR-RT-03] builds ws:// or wss:// from the page origin', () => {
    expect(realtimeUrl({ protocol: 'http:', host: 'hub.local:3000' }, '/api/v1/ws')).toBe(
      'ws://hub.local:3000/api/v1/ws',
    );
    expect(realtimeUrl({ protocol: 'https:', host: 'hub' }, '/api/v1/ws')).toBe(
      'wss://hub/api/v1/ws',
    );
  });
});
