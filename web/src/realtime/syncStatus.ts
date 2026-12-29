import type { HubConnection } from '../store/deviceStore';
import type { RetryInfo, SyncReason, Timers } from './RealtimeClient';

/** After this long without a live connection, the data on screen is marked stale (ADR-0008). */
export const STALE_AFTER_MS = 10_000;
/** How long the "Resynced: …" notice stays up. */
export const NOTICE_MS = 10_000;

export type SyncNoticeKind = 'restart' | 'gap';

export interface SyncState {
  /** The realtime connection, as the header indicator shows it. */
  connection: HubConnection;
  /** When the last snapshot was applied (ms). */
  syncedAt?: number;
  /** Since when there has been no live connection (ms); absent while live. */
  lostAt?: number;
  /** The reconnect attempt that is scheduled next (1-based), while reconnecting. */
  attempt?: number;
  /** When that attempt starts (ms). */
  nextRetryAt?: number;
  /** True once the connection has been down for STALE_AFTER_MS: data may be out of date. */
  stale: boolean;
  /** "Resynced: the hub restarted / some updates were missed", for NOTICE_MS. */
  notice?: { kind: SyncNoticeKind; at: number };
  /** A Resync now is running. */
  resyncing: boolean;
}

const INITIAL: SyncState = { connection: 'connecting', stale: false, resyncing: false };

/**
 * The sync-status state machine behind the header indicator (ADR-0008 "Sync status"). It is fed by
 * the realtime client (status, retries, applied snapshots) and owns two timers: the stale mark and
 * the notice's lifetime. Compatible with useSyncExternalStore.
 */
export class SyncStatusStore {
  private state: SyncState = INITIAL;
  private listeners = new Set<() => void>();
  private staleTimer: unknown = null;
  private noticeTimer: unknown = null;

  constructor(
    private readonly timers: Timers,
    private readonly now: () => number,
  ) {}

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getSnapshot = (): SyncState => this.state;

  /** The realtime client's connection status changed. */
  setConnection(c: HubConnection): void {
    if (c === this.state.connection) return;
    if (c === 'online') {
      this.clearStale();
      this.set({
        connection: c,
        stale: false,
        lostAt: undefined,
        attempt: undefined,
        nextRetryAt: undefined,
      });
      return;
    }
    if (c === 'unauthenticated') {
      this.clearStale();
      this.set({ connection: c, attempt: undefined, nextRetryAt: undefined, resyncing: false });
      return;
    }
    // connecting, reconnecting or offline: start the stale clock once per outage.
    const lostAt = this.state.lostAt ?? this.now();
    if (this.staleTimer === null && !this.state.stale) {
      const wait = Math.max(0, lostAt + STALE_AFTER_MS - this.now());
      this.staleTimer = this.timers.setTimeout(() => {
        this.staleTimer = null;
        if (this.state.connection !== 'online') this.set({ stale: true });
      }, wait);
    }
    this.set({ connection: c, lostAt });
  }

  /** A reconnect was scheduled. */
  retry(info: RetryInfo): void {
    // A Resync now that could not reach the hub ends here; the normal backoff takes over.
    this.set({ attempt: info.attempt, nextRetryAt: this.now() + info.delayMs, resyncing: false });
  }

  /** A snapshot was applied: the data is current. A restart or a gap shows a short notice. */
  synced(reason: SyncReason): void {
    const at = this.now();
    const patch: Partial<SyncState> = { syncedAt: at, resyncing: false };
    if (reason === 'restart' || reason === 'gap') {
      patch.notice = { kind: reason, at };
      if (this.noticeTimer !== null) this.timers.clearTimeout(this.noticeTimer);
      this.noticeTimer = this.timers.setTimeout(() => {
        this.noticeTimer = null;
        this.set({ notice: undefined });
      }, NOTICE_MS);
    }
    this.set(patch);
  }

  /** The user pressed Resync now. */
  resyncStarted(): void {
    this.set({ resyncing: true });
  }

  dismissNotice(): void {
    if (this.noticeTimer !== null) this.timers.clearTimeout(this.noticeTimer);
    this.noticeTimer = null;
    if (this.state.notice) this.set({ notice: undefined });
  }

  /** Sign-out: forget everything. */
  reset(): void {
    this.clearStale();
    this.dismissNotice();
    this.state = INITIAL;
    this.emit();
  }

  private clearStale(): void {
    if (this.staleTimer !== null) this.timers.clearTimeout(this.staleTimer);
    this.staleTimer = null;
  }

  private set(patch: Partial<SyncState>): void {
    const next = { ...this.state, ...patch };
    for (const k of Object.keys(next) as (keyof SyncState)[])
      if (next[k] === undefined) delete next[k];
    this.state = next;
    this.emit();
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}

const pad = (n: number) => String(n).padStart(2, '0');

/** HH:MM:SS in the browser's local time. */
export function clockTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export const NOTICE_TEXT: Record<SyncNoticeKind, string> = {
  restart: 'Resynced: the hub restarted',
  gap: 'Resynced: some updates were missed',
};

/** The header indicator's short label per connection state (FR-UI-07). */
export const SYNC_TEXT: Record<HubConnection, string> = {
  connecting: 'Connecting…',
  online: 'Live',
  reconnecting: 'Reconnecting…',
  offline: 'Offline',
  unauthenticated: 'Signed out',
};
