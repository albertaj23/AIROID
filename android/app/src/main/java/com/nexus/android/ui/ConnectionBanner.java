package com.nexus.android.ui;

import androidx.annotation.StringRes;
import com.nexus.android.R;
import com.nexus.core.ConnectionState;
import com.nexus.core.ws.Payloads;

/** The global connection banner (FR-UI-07): hidden while online, otherwise a short status line. */
public final class ConnectionBanner {
    public final boolean visible;
    @StringRes public final int text;
    /** True for states the user must act on (sign in again). */
    public final boolean error;

    private ConnectionBanner(boolean visible, int text, boolean error) {
        this.visible = visible;
        this.text = text;
        this.error = error;
    }

    /**
     * The banner for the socket state, or, while online, for a {@code server:status} that is not
     * {@code ok} (degraded, shutting_down).
     */
    public static ConnectionBanner of(ConnectionState state, Payloads.Status server) {
        if (state == ConnectionState.ONLINE && server != null && server.status != null) {
            if ("shutting_down".equals(server.status)) return new ConnectionBanner(true, R.string.banner_shutting_down, false);
            if (!"ok".equals(server.status)) return new ConnectionBanner(true, R.string.banner_degraded, true);
        }
        return of(state);
    }

    public static ConnectionBanner of(ConnectionState state) {
        if (state == null) return new ConnectionBanner(true, R.string.banner_offline, false);
        switch (state) {
            case ONLINE:
                return new ConnectionBanner(false, R.string.banner_online, false);
            case CONNECTING:
                return new ConnectionBanner(true, R.string.banner_connecting, false);
            case RECONNECTING:
                return new ConnectionBanner(true, R.string.banner_reconnecting, false);
            case UNAUTHENTICATED:
                return new ConnectionBanner(true, R.string.banner_unauthenticated, true);
            case OFFLINE:
            default:
                return new ConnectionBanner(true, R.string.banner_offline, false);
        }
    }
}
