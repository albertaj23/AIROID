import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  RealtimeClient,
  type RealtimeEnv,
  type RetryInfo,
  type SyncReason,
} from '../../src/realtime/RealtimeClient';
import {
  NOTICE_MS,
  NOTICE_TEXT,
  STALE_AFTER_MS,
  SyncStatusStore,
  clockTime,
} from '../../src/realtime/syncStatus';
import { BOOT_A, BOOT_B, envelope, hello, stateAt, LIGHT_ID } from '../mocks/factories';
import { FakeWebSocket } from '../mocks/fakeWebSocket';

const T0 = Date.parse('2026-12-24T09:00:00.000Z');
const timers = {
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimeout: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  FakeWebSocket.reset();
});
afterEach(() => {
  vi.useRealTimers();
});

const store = () => new SyncStatusStore(timers, () => Date.now());

describe('SyncStatusStore (ADR-0008 sync status, fake timers)', () => {
  it('[FR-UI-07] starts connecting; Live records the sync time', () => {
    const s = store();
    expect(s.getSnapshot()).toEqual({ connection: 'connecting', stale: false, resyncing: false });
    vi.advanceTimersByTime(1_500);
    s.synced('connect');
    s.setConnection('online');
    expect(s.getSnapshot()).toEqual({
      connection: 'online',
      syncedAt: T0 + 1_500,
      stale: false,
      resyncing: false,
    });
    expect(s.getSnapshot().notice).toBeUndefined(); // a first sync is not "resynced"
  });

  it('[FR-UI-07][FR-RT-03] Reconnecting shows the attempt and the next retry; stale after exactly 10 s', () => {
    const s = store();
    s.synced('connect');
    s.setConnection('online');
    vi.advanceTimersByTime(5_000);
    s.setConnection('reconnecting');
    s.retry({ attempt: 1, delayMs: 500 });
    expect(s.getSnapshot()).toMatchObject({
      connection: 'reconnecting',
      lostAt: T0 + 5_000,
      attempt: 1,
      nextRetryAt: T0 + 5_500,
      stale: false,
    });
    vi.advanceTimersByTime(4_000);
    s.retry({ attempt: 3, delayMs: 2_000 });
    expect(s.getSnapshot()).toMatchObject({ attempt: 3, nextRetryAt: T0 + 11_000 });
    vi.advanceTimersByTime(STALE_AFTER_MS - 4_000 - 1);
    expect(s.getSnapshot().stale).toBe(false);
    vi.advanceTimersByTime(1);
    expect(s.getSnapshot().stale).toBe(true);
    // Back: Live clears the outage fields and the stale mark.
    s.synced('connect');
    s.setConnection('online');
    expect(s.getSnapshot()).toEqual({
      connection: 'online',
      syncedAt: T0 + 15_000,
      stale: false,
      resyncing: false,
    });
  });

  it('[FR-RT-03] a reconnect within 10 s never marks the data stale', () => {
    const s = store();
    s.setConnection('online');
    s.setConnection('reconnecting');
    vi.advanceTimersByTime(9_000);
    s.setConnection('online');
    vi.advanceTimersByTime(60_000);
    expect(s.getSnapshot().stale).toBe(false);
  });

  it('[FR-UI-07] the stale clock runs once per outage, across reconnecting ↔ offline', () => {
    const s = store();
    s.setConnection('online');
    s.setConnection('reconnecting');
    vi.advanceTimersByTime(6_000);
    s.setConnection('offline');
    expect(s.getSnapshot()).toMatchObject({ connection: 'offline', lostAt: T0 });
    vi.advanceTimersByTime(4_000);
    expect(s.getSnapshot().stale).toBe(true);
  });

  it('[FR-RT-04] a hub restart shows "Resynced: the hub restarted" for 10 s', () => {
    const s = store();
    s.synced('restart');
    expect(s.getSnapshot().notice).toEqual({ kind: 'restart', at: T0 });
    expect(NOTICE_TEXT.restart).toBe('Resynced: the hub restarted');
    vi.advanceTimersByTime(NOTICE_MS - 1);
    expect(s.getSnapshot().notice).toBeDefined();
    vi.advanceTimersByTime(1);
    expect(s.getSnapshot().notice).toBeUndefined();
  });

  it('[FR-RT-04] a sequence gap shows "Resynced: some updates were missed"; a new notice restarts the timer', () => {
    const s = store();
    s.synced('gap');
    vi.advanceTimersByTime(8_000);
    s.synced('gap');
    vi.advanceTimersByTime(8_000);
    expect(s.getSnapshot().notice).toEqual({ kind: 'gap', at: T0 + 8_000 });
    expect(NOTICE_TEXT.gap).toBe('Resynced: some updates were missed');
    s.dismissNotice();
    expect(s.getSnapshot().notice).toBeUndefined();
  });

  it('[FR-UI-07] Resync now: resyncing until the snapshot lands or a retry takes over', () => {
    const s = store();
    s.resyncStarted();
    expect(s.getSnapshot().resyncing).toBe(true);
    s.synced('manual');
    expect(s.getSnapshot()).toMatchObject({ resyncing: false, syncedAt: T0 });
    expect(s.getSnapshot().notice).toBeUndefined();
    s.resyncStarted();
    s.retry({ attempt: 1, delayMs: 500 });
    expect(s.getSnapshot().resyncing).toBe(false);
  });

  it('[FR-AUTH-03] signed out (4001) stops the stale clock; reset forgets everything', () => {
    const s = store();
    s.setConnection('online');
    s.setConnection('reconnecting');
    s.setConnection('unauthenticated');
    vi.advanceTimersByTime(STALE_AFTER_MS * 2);
    expect(s.getSnapshot()).toMatchObject({ connection: 'unauthenticated', stale: false });
    s.synced('restart');
    s.reset();
    expect(s.getSnapshot()).toEqual({ connection: 'connecting', stale: false, resyncing: false });
    vi.advanceTimersByTime(NOTICE_MS);
    expect(s.getSnapshot().notice).toBeUndefined();
  });

  it('notifies subscribers and formats HH:MM:SS in local time', () => {
    const s = store();
    const l = vi.fn();
    const off = s.subscribe(l);
    s.setConnection('online');
    s.setConnection('online'); // no change, no notification
    expect(l).toHaveBeenCalledTimes(1);
    off();
    s.setConnection('offline');
    expect(l).toHaveBeenCalledTimes(1);
    const d = new Date(2026, 11, 24, 7, 5, 9);
    expect(clockTime(d.getTime())).toBe('07:05:09');
  });
});

// ---- the realtime client's side: retries, reasons, Resync now ----

const quiet: RealtimeEnv = {
  isOnline: () => true,
  onOnline: () => () => {},
  onOffline: () => () => {},
  onVisible: () => () => {},
};

function client(snapshot = vi.fn(() => Promise.resolve())) {
  const retries: RetryInfo[] = [];
  const synced: SyncReason[] = [];
  const unauth = vi.fn();
  const c = new RealtimeClient({
    url: 'ws://localhost:3000/api/v1/ws',
    sink: { reset: vi.fn(), handle: vi.fn(), snapshot },
    WebSocket: FakeWebSocket,
    timers,
    random: () => 0.5,
    env: quiet,
    onRetry: (r) => retries.push(r),
    onSynced: (r) => synced.push(r),
    onUnauthenticated: unauth,
  });
  return { c, retries, synced, unauth, snapshot };
}

async function handshake(bootId = BOOT_A) {
  const ws = FakeWebSocket.last();
  ws.open();
  ws.serverSend(hello(1, bootId));
  await vi.advanceTimersByTimeAsync(0);
  return ws;
}

describe('RealtimeClient sync reporting (ADR-0008)', () => {
  it('[FR-RT-03] reports each scheduled retry with its 1-based attempt and backoff delay', async () => {
    const h = client();
    h.c.start();
    FakeWebSocket.last().serverClose(1006);
    FakeWebSocket.last().serverClose(1006); // same socket: ignored after the first close
    expect(h.retries).toEqual([{ attempt: 1, delayMs: 500 }]);
    await vi.advanceTimersByTimeAsync(500);
    FakeWebSocket.last().serverClose(1006);
    await vi.advanceTimersByTimeAsync(1_000);
    FakeWebSocket.last().serverClose(1006);
    expect(h.retries).toEqual([
      { attempt: 1, delayMs: 500 },
      { attempt: 2, delayMs: 1_000 },
      { attempt: 3, delayMs: 2_000 },
    ]);
    h.c.stop();
  });

  it('[FR-RT-04] reports why each snapshot ran: connect, then restart after a new bootId', async () => {
    const h = client();
    h.c.start();
    await handshake(BOOT_A);
    expect(h.synced).toEqual(['connect']);
    FakeWebSocket.last().serverClose(1001);
    await vi.advanceTimersByTimeAsync(500);
    await handshake(BOOT_B);
    expect(h.synced).toEqual(['connect', 'restart']);
    // Same boot again: a plain reconnect.
    FakeWebSocket.last().serverClose(1006);
    await vi.advanceTimersByTimeAsync(500);
    await handshake(BOOT_B);
    expect(h.synced).toEqual(['connect', 'restart', 'connect']);
    h.c.stop();
  });

  it('[FR-RT-04] a seq gap resyncs and is reported as "gap"', async () => {
    const h = client();
    h.c.start();
    const ws = await handshake();
    ws.serverSend(
      envelope('DeviceUpdatedMessage.brightness', 4, {
        state: stateAt(LIGHT_ID, 9, { power: true }),
        changed: ['power'],
      }),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(h.snapshot).toHaveBeenCalledTimes(2);
    expect(h.synced).toEqual(['connect', 'gap']);
    h.c.stop();
  });

  it('[FR-UI-07] Resync now drops the live socket and runs reconnect → subscribe → snapshot', async () => {
    const h = client();
    h.c.start();
    const first = await handshake();
    h.c.resyncNow();
    expect(first.closedByClient).toEqual({ code: 4000, reason: 'resync' });
    expect(FakeWebSocket.instances).toHaveLength(2);
    const second = await handshake();
    expect(second.sentTypes()).toEqual(['client:subscribe']);
    expect(h.snapshot).toHaveBeenCalledTimes(2);
    expect(h.synced).toEqual(['connect', 'manual']);
    h.c.stop();
  });

  it('[FR-UI-07] Resync now skips the backoff wait while reconnecting, and does nothing when stopped', async () => {
    const h = client();
    h.c.start();
    FakeWebSocket.last().serverClose(1006);
    await vi.advanceTimersByTimeAsync(500);
    FakeWebSocket.last().serverClose(1006); // now waiting 1 s
    expect(FakeWebSocket.instances).toHaveLength(2);
    h.c.resyncNow();
    expect(FakeWebSocket.instances).toHaveLength(3);
    await handshake();
    expect(h.synced).toEqual(['manual']);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(FakeWebSocket.instances).toHaveLength(3); // the old retry timer was cleared
    h.c.stop();
    h.c.resyncNow();
    expect(FakeWebSocket.instances).toHaveLength(3);
  });

  it('[FR-AUTH-03] close 4001 reports "closed"; a 401 snapshot reports "http"', async () => {
    const a = client();
    a.c.start();
    await handshake();
    FakeWebSocket.last().serverClose(4001);
    expect(a.unauth).toHaveBeenCalledWith('closed');

    const { ApiError } = await import('../../src/api/errors');
    const b = client(vi.fn(() => Promise.reject(new ApiError(401, 'UNAUTHENTICATED', 'no'))));
    b.c.start();
    await handshake();
    expect(b.unauth).toHaveBeenCalledWith('http');
  });
});
