package com.nexus.core;

import java.util.Objects;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

/**
 * The sync-status state machine (ADR-0008): listens to one {@link RealtimeClient} and the platform
 * network hint, and publishes a {@link SyncStatus} whenever what the indicator shows changes,
 * including once a second while a retry countdown runs, when the data turns stale
 * ({@link #STALE_AFTER_MS} after the connection was lost) and when a resync notice expires
 * ({@link #NOTICE_MS}).
 *
 * <p>It only renders what the client reports; it never schedules reconnects itself (the client's
 * backoff, foreground gate and per-hub token rules stay in {@link RealtimeClient}). Time comes from
 * the injected clock and timers from the injected {@link Scheduler}, so tests need no sleeps.
 */
public final class SyncMonitor implements RealtimeClient.Listener {
    /** Data shown while not live is marked stale after this long. */
    public static final long STALE_AFTER_MS = 10_000;
    /** How long the "Resynced: …" notice stays. */
    public static final long NOTICE_MS = 6_000;
    /** Countdown refresh while a retry is scheduled. */
    public static final long TICK_MS = 1_000;

    private final Scheduler scheduler;
    private final LongSupplier clock;
    private final Consumer<SyncStatus> sink;

    private ConnectionState state = ConnectionState.OFFLINE;
    private long lastSyncedAt;
    /** When the live connection was lost; 0 while live or before the first sync. */
    private long lostAt;
    private int attempt;
    /** When the scheduled retry runs; 0 when none is scheduled. */
    private long retryAt;
    private boolean networkMissing;
    private SyncStatus.Notice notice;
    private String signedOutReason;
    private SyncStatus last;
    private Scheduler.Cancellable tick;
    private Scheduler.Cancellable noticeTimer;

    public SyncMonitor(Scheduler scheduler, LongSupplier clock, Consumer<SyncStatus> sink) {
        this.scheduler = Objects.requireNonNull(scheduler);
        this.clock = Objects.requireNonNull(clock);
        this.sink = Objects.requireNonNull(sink);
    }

    /** The current status (also what was last published). */
    public synchronized SyncStatus current() {
        return last != null ? last : compute();
    }

    /** The platform network hint (Android NetworkCallback). */
    public synchronized void networkHint(boolean available) {
        networkMissing = !available;
        publish();
    }

    /** Forget everything (sign-out, hub switch). */
    public synchronized void reset() {
        state = ConnectionState.OFFLINE;
        lastSyncedAt = lostAt = retryAt = 0;
        attempt = 0;
        notice = null;
        signedOutReason = null;
        cancel(tick);
        cancel(noticeTimer);
        tick = noticeTimer = null;
        publish();
    }

    // ------------------------------------------------------------------ RealtimeClient.Listener

    @Override
    public synchronized void onConnectionStateChanged(ConnectionState next) {
        long now = clock.getAsLong();
        if (next != ConnectionState.ONLINE && state == ConnectionState.ONLINE && lostAt == 0) lostAt = now;
        if (next == ConnectionState.ONLINE) {
            lostAt = 0;
            attempt = 0;
            retryAt = 0;
        } else if (next == ConnectionState.OFFLINE || next == ConnectionState.UNAUTHENTICATED) {
            retryAt = 0; // nothing is scheduled any more
        }
        if (next != ConnectionState.UNAUTHENTICATED) signedOutReason = null;
        state = next;
        publish();
    }

    @Override
    public synchronized void onRetryScheduled(int attemptNumber, long delayMs) {
        attempt = attemptNumber;
        retryAt = clock.getAsLong() + Math.max(0, delayMs);
        publish();
    }

    @Override
    public synchronized void onSynced() {
        lastSyncedAt = clock.getAsLong();
        lostAt = 0;
        publish();
    }

    @Override
    public synchronized void onResynced(RealtimeClient.ResyncReason reason) {
        notice = reason == RealtimeClient.ResyncReason.HUB_RESTARTED
                ? SyncStatus.Notice.HUB_RESTARTED
                : SyncStatus.Notice.MISSED_UPDATES;
        cancel(noticeTimer);
        noticeTimer = scheduler.schedule(() -> {
            synchronized (SyncMonitor.this) {
                notice = null;
                noticeTimer = null;
                publish();
            }
        }, NOTICE_MS);
        publish();
    }

    @Override
    public synchronized void onSignedOut(String reason) {
        signedOutReason = reason;
    }

    // ------------------------------------------------------------------ computation

    private SyncStatus compute() {
        long now = clock.getAsLong();
        SyncStatus.Kind kind;
        switch (state) {
            case ONLINE -> kind = SyncStatus.Kind.LIVE;
            case UNAUTHENTICATED -> kind = SyncStatus.Kind.SIGNED_OUT;
            case OFFLINE -> kind = SyncStatus.Kind.OFFLINE;
            case CONNECTING -> kind = networkMissing ? SyncStatus.Kind.OFFLINE : SyncStatus.Kind.CONNECTING;
            default -> kind = networkMissing ? SyncStatus.Kind.OFFLINE : SyncStatus.Kind.RECONNECTING;
        }
        boolean live = kind == SyncStatus.Kind.LIVE;
        boolean stale = !live && lastSyncedAt > 0 && lostAt > 0 && now - lostAt >= STALE_AFTER_MS;
        boolean retrying = !live && kind != SyncStatus.Kind.SIGNED_OUT && retryAt > 0;
        long nextIn = retrying ? Math.max(0, retryAt - now) : -1;
        return new SyncStatus(kind, lastSyncedAt, retrying ? attempt : 0, nextIn, stale,
                networkMissing, notice, kind == SyncStatus.Kind.SIGNED_OUT ? signedOutReason : null);
    }

    /** Publishes when the visible status changed, and keeps the 1 s tick armed while it can change. */
    private void publish() {
        SyncStatus next = compute();
        if (!next.equals(last)) {
            last = next;
            sink.accept(next);
        }
        armTick(next);
    }

    private void armTick(SyncStatus s) {
        boolean countdown = s.nextRetryInMs > 0;
        boolean staleSoon = !s.stale && s.kind != SyncStatus.Kind.LIVE && s.kind != SyncStatus.Kind.SIGNED_OUT
                && lastSyncedAt > 0 && lostAt > 0;
        if (!countdown && !staleSoon) {
            cancel(tick);
            tick = null;
            return;
        }
        if (tick != null) return;
        long now = clock.getAsLong();
        long delay = TICK_MS;
        if (countdown) delay = Math.min(delay, Math.max(1, (s.nextRetryInMs - 1) % TICK_MS + 1));
        if (staleSoon) delay = Math.min(delay, Math.max(1, lostAt + STALE_AFTER_MS - now));
        tick = scheduler.schedule(() -> {
            synchronized (SyncMonitor.this) {
                tick = null;
                publish();
            }
        }, delay);
    }

    private static void cancel(Scheduler.Cancellable c) {
        if (c != null) c.cancel();
    }
}
