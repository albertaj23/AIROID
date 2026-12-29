package com.nexus.android.ui;

import com.nexus.android.R;
import com.nexus.core.SyncStatus;
import com.nexus.core.ws.Payloads;
import java.time.ZoneId;

/**
 * The sync indicator (ADR-0008) shown on every screen with live data: one line for the state, an
 * optional second line (stale data, or the "Resynced" notice), and the Resync now action.
 * Pure presentation of {@link SyncStatus}; the state machine is {@link com.nexus.core.SyncMonitor}.
 */
public final class SyncBanner {
    public final UiText text;
    /** Second line, or null. */
    public final UiText detail;
    /** Use the error colours (the user must act, or the hub reports a problem). */
    public final boolean error;
    /** Show "Resync now". */
    public final boolean resyncAction;
    /** The device data on screen is stale (dim it). */
    public final boolean stale;

    private SyncBanner(UiText text, UiText detail, boolean error, boolean resyncAction, boolean stale) {
        this.text = text;
        this.detail = detail;
        this.error = error;
        this.resyncAction = resyncAction;
        this.stale = stale;
    }

    public static SyncBanner of(SyncStatus s, Payloads.Status server, ZoneId zone) {
        if (s == null) s = SyncStatus.offline();
        UiText notice = s.notice == null ? null
                : UiText.res(s.notice == SyncStatus.Notice.HUB_RESTARTED ? R.string.sync_resynced_restart : R.string.sync_resynced_gap);
        UiText staleText = s.stale && s.lastSyncedAtMs > 0 ? UiText.res(R.string.sync_stale, Times.clock(s.lastSyncedAtMs, zone)) : null;
        switch (s.kind) {
            case LIVE: {
                if (server != null && "shutting_down".equals(server.status)) {
                    return new SyncBanner(UiText.res(R.string.banner_shutting_down), notice, false, true, false);
                }
                if (server != null && server.status != null && !"ok".equals(server.status)) {
                    return new SyncBanner(UiText.res(R.string.banner_degraded), notice, true, true, false);
                }
                UiText live = s.lastSyncedAtMs > 0
                        ? UiText.res(R.string.sync_live, Times.clock(s.lastSyncedAtMs, zone))
                        : UiText.res(R.string.sync_live_never);
                return new SyncBanner(live, notice, false, true, false);
            }
            case CONNECTING:
                return new SyncBanner(UiText.res(R.string.sync_connecting), staleText, false, true, s.stale);
            case RECONNECTING: {
                UiText t;
                if (s.attempt <= 0) t = UiText.res(R.string.sync_reconnecting_plain);
                else if (s.nextRetryInMs > 0) t = UiText.res(R.string.sync_reconnecting, s.attempt, seconds(s.nextRetryInMs));
                else t = UiText.res(R.string.sync_reconnecting_now, s.attempt);
                return new SyncBanner(t, staleText, false, true, s.stale);
            }
            case SIGNED_OUT:
                return new SyncBanner(UiText.res(R.string.sync_signed_out),
                        s.signedOutReason == null ? null : UiText.raw(s.signedOutReason), true, false, true);
            case OFFLINE:
            default: {
                UiText t;
                if (s.networkMissing) {
                    t = s.nextRetryInMs > 0
                            ? UiText.res(R.string.sync_offline_network_retry, seconds(s.nextRetryInMs))
                            : UiText.res(R.string.sync_offline_network);
                } else {
                    t = UiText.res(R.string.sync_offline);
                }
                return new SyncBanner(t, staleText, false, true, s.stale);
            }
        }
    }

    /** Whole seconds, rounded up, so the countdown never shows 0 before the retry runs. */
    static int seconds(long ms) {
        return (int) ((ms + 999) / 1000);
    }
}
