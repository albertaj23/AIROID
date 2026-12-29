package com.nexus.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.content.Context;
import android.os.Looper;
import android.view.View;
import android.widget.TextView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.testing.TestApp;
import com.nexus.android.ui.SyncBanner;
import com.nexus.core.SyncStatus;
import com.nexus.core.SyncStatus.Kind;
import com.nexus.core.ws.Payloads;
import java.time.ZoneId;
import org.junit.Test;
import org.junit.runner.RunWith;

/** The sync indicator (ADR-0008): every state's text, stale dimming, the notice and Resync now. */
@RunWith(AndroidJUnit4.class)
public class SyncBannerTest {
    private static final long SYNCED = java.time.Instant.parse("2026-12-23T10:15:30Z").toEpochMilli();
    private static final ZoneId UTC = ZoneId.of("UTC");
    private final Context ctx = ApplicationProvider.getApplicationContext();

    private static SyncStatus status(Kind kind, int attempt, long nextIn, boolean stale, boolean noNet,
            SyncStatus.Notice notice, String reason) {
        return new SyncStatus(kind, SYNCED, attempt, nextIn, stale, noNet, notice, reason);
    }

    private String render(SyncBanner b) {
        String t = b.text.resolve(ctx);
        return b.detail == null ? t : t + "\n" + b.detail.resolve(ctx);
    }

    @Test
    public void FR_UI_07_liveShowsSyncedTimeAndTheResyncNotice() {
        assertEquals("Live · synced 10:15:30", render(SyncBanner.of(status(Kind.LIVE, 0, -1, false, false, null, null), null, UTC)));
        assertEquals("Live · synced 10:15:30\nResynced: the hub restarted, data reloaded.",
                render(SyncBanner.of(status(Kind.LIVE, 0, -1, false, false, SyncStatus.Notice.HUB_RESTARTED, null), null, UTC)));
        assertEquals("Live · synced 10:15:30\nResynced: missed updates, data reloaded.",
                render(SyncBanner.of(status(Kind.LIVE, 0, -1, false, false, SyncStatus.Notice.MISSED_UPDATES, null), null, UTC)));
        SyncBanner live = SyncBanner.of(status(Kind.LIVE, 0, -1, false, false, null, null), null, UTC);
        assertTrue(live.resyncAction);
        assertFalse(live.error);
        assertFalse(live.stale);
    }

    @Test
    public void NFR_REL_02_reconnectingShowsAttemptCountdownAndStaleData() {
        assertEquals("Reconnecting (attempt 3) · next try in 4 s",
                render(SyncBanner.of(status(Kind.RECONNECTING, 3, 3_001, false, false, null, null), null, UTC)));
        assertEquals("Reconnecting (attempt 3) · trying now…",
                render(SyncBanner.of(status(Kind.RECONNECTING, 3, 0, false, false, null, null), null, UTC)));
        SyncBanner stale = SyncBanner.of(status(Kind.RECONNECTING, 4, 8_000, true, false, null, null), null, UTC);
        assertEquals("Reconnecting (attempt 4) · next try in 8 s\nData from 10:15:30 may be out of date.", render(stale));
        assertTrue(stale.stale);
        assertTrue(stale.resyncAction);
    }

    @Test
    public void NFR_REL_02_offlineWithAndWithoutTheNetworkHint() {
        assertEquals("Offline: this phone has no network · next try in 2 s",
                render(SyncBanner.of(status(Kind.OFFLINE, 2, 1_500, false, true, null, null), null, UTC)));
        assertEquals("Offline: this phone has no network.",
                render(SyncBanner.of(status(Kind.OFFLINE, 0, -1, false, true, null, null), null, UTC)));
        assertEquals("Offline. Not connected to the hub.",
                render(SyncBanner.of(status(Kind.OFFLINE, 0, -1, false, false, null, null), null, UTC)));
    }

    @Test
    public void NFR_SEC_01_signedOutShowsTheReasonAndNoResync() {
        SyncBanner b = SyncBanner.of(status(Kind.SIGNED_OUT, 0, -1, false, false, null, "session revoked"), null, UTC);
        assertEquals("Signed out by the hub.\nsession revoked", render(b));
        assertTrue(b.error);
        assertFalse(b.resyncAction);
    }

    @Test
    public void FR_UI_07_hubStatusWinsWhileLive() {
        Payloads.Status down = new Payloads.Status();
        down.status = "shutting_down";
        assertEquals(ctx.getString(R.string.banner_shutting_down),
                render(SyncBanner.of(status(Kind.LIVE, 0, -1, false, false, null, null), down, UTC)));
        Payloads.Status degraded = new Payloads.Status();
        degraded.status = "degraded";
        assertTrue(SyncBanner.of(status(Kind.LIVE, 0, -1, false, false, null, null), degraded, UTC).error);
        assertEquals("a non-live state ignores a stale server status", "Offline. Not connected to the hub.",
                render(SyncBanner.of(status(Kind.OFFLINE, 0, -1, false, false, null, null), down, UTC)));
        assertNull(SyncBanner.of(null, null, UTC).detail);
    }

    @Test
    public void FR_UI_07_deviceListDimsStaleDataAndResyncNowReconnects() {
        FakeRepository repo = TestApp.install(FakeRepository.withDevices());
        try (ActivityScenario<MainActivity> s = ActivityScenario.launch(MainActivity.class)) {
            s.onActivity(a -> {
                TextView banner = a.findViewById(R.id.connection_banner);
                View list = a.findViewById(R.id.swipe_refresh);
                repo.sync.setValue(status(Kind.LIVE, 0, -1, false, false, null, null));
                shadowOf(Looper.getMainLooper()).idle();
                assertTrue(banner.getText().toString().startsWith("Live · synced "));
                assertEquals(1f, list.getAlpha(), 0f);

                repo.sync.setValue(status(Kind.RECONNECTING, 2, 2_000, true, false, null, null));
                shadowOf(Looper.getMainLooper()).idle();
                assertTrue(banner.getText().toString().startsWith("Reconnecting (attempt 2) · next try in 2 s\nData from "));
                assertEquals("stale data stays visible but dimmed", 0.5f, list.getAlpha(), 0f);

                View resync = a.findViewById(R.id.resync_now);
                assertEquals(View.VISIBLE, resync.getVisibility());
                resync.performClick();
                assertTrue(repo.calls.contains("resyncNow"));

                repo.sync.setValue(status(Kind.LIVE, 0, -1, false, false, SyncStatus.Notice.MISSED_UPDATES, null));
                shadowOf(Looper.getMainLooper()).idle();
                assertTrue(banner.getText().toString().endsWith("Resynced: missed updates, data reloaded."));
                assertEquals(1f, list.getAlpha(), 0f);
            });
        }
    }
}
