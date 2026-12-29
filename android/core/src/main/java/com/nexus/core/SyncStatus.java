package com.nexus.core;

import java.util.Objects;

/**
 * What the sync indicator shows (ADR-0008 "Sync status"): one immutable value computed by
 * {@link SyncMonitor}. Times are wall-clock milliseconds from the monitor's injected clock.
 */
public final class SyncStatus {
    /** The indicator's state. */
    public enum Kind {
        /** First connection after sign-in or start. */
        CONNECTING,
        /** Socket open and the last snapshot applied. */
        LIVE,
        /** Socket lost; a retry is scheduled or running. */
        RECONNECTING,
        /** No network on this device (a hint), or realtime is stopped (background). */
        OFFLINE,
        /** The hub ended the session (4001 / 401): back to sign-in with {@link #signedOutReason}. */
        SIGNED_OUT
    }

    /** A short notice after the data was reloaded. */
    public enum Notice {
        HUB_RESTARTED,
        MISSED_UPDATES
    }

    public final Kind kind;
    /** When the last snapshot was applied; 0 = never on this sign-in. */
    public final long lastSyncedAtMs;
    /** Number of the next (or running) reconnect attempt, 1-based; 0 when none is scheduled. */
    public final int attempt;
    /** Milliseconds until the next retry; 0 when it is due or running, -1 when none is scheduled. */
    public final long nextRetryInMs;
    /** The shown data is older than {@link SyncMonitor#STALE_AFTER_MS} without a live connection. */
    public final boolean stale;
    /** The platform reports no network (hint only: a hub over the phone's own hotspot still works). */
    public final boolean networkMissing;
    /** Set for a few seconds after a resync caused by a hub restart or missed updates; else null. */
    public final Notice notice;
    /** The hub's close reason when {@link Kind#SIGNED_OUT}; may be null. */
    public final String signedOutReason;

    public SyncStatus(Kind kind, long lastSyncedAtMs, int attempt, long nextRetryInMs, boolean stale,
            boolean networkMissing, Notice notice, String signedOutReason) {
        this.kind = Objects.requireNonNull(kind);
        this.lastSyncedAtMs = lastSyncedAtMs;
        this.attempt = attempt;
        this.nextRetryInMs = nextRetryInMs;
        this.stale = stale;
        this.networkMissing = networkMissing;
        this.notice = notice;
        this.signedOutReason = signedOutReason;
    }

    /** The status before realtime has started. */
    public static SyncStatus offline() {
        return new SyncStatus(Kind.OFFLINE, 0, 0, -1, false, false, null, null);
    }

    @Override
    public boolean equals(Object o) {
        if (!(o instanceof SyncStatus)) return false;
        SyncStatus t = (SyncStatus) o;
        return kind == t.kind && lastSyncedAtMs == t.lastSyncedAtMs && attempt == t.attempt
                && nextRetryInMs == t.nextRetryInMs && stale == t.stale && networkMissing == t.networkMissing
                && notice == t.notice && Objects.equals(signedOutReason, t.signedOutReason);
    }

    @Override
    public int hashCode() {
        return Objects.hash(kind, lastSyncedAtMs, attempt, nextRetryInMs, stale, networkMissing, notice, signedOutReason);
    }

    @Override
    public String toString() {
        return "SyncStatus{" + kind + " synced=" + lastSyncedAtMs + " attempt=" + attempt + " next=" + nextRetryInMs
                + (stale ? " stale" : "") + (networkMissing ? " no-network" : "")
                + (notice != null ? " notice=" + notice : "") + (signedOutReason != null ? " reason=" + signedOutReason : "") + "}";
    }
}
