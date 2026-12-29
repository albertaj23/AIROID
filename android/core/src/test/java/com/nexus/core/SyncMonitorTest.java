package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;

import com.nexus.core.testing.FakeScheduler;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * The ADR-0008 sync-status state machine with a fake clock and scheduler (no sleeps). The clock is
 * the scheduler's own time plus a fixed wall-clock origin.
 */
class SyncMonitorTest {
    private static final long T0 = 1_766_484_000_000L; // a fixed wall-clock origin
    private final FakeScheduler scheduler = new FakeScheduler();
    private final List<SyncStatus> published = new CopyOnWriteArrayList<>();
    private final SyncMonitor monitor = new SyncMonitor(scheduler, () -> T0 + scheduler.now(), published::add);

    private SyncStatus now() {
        return monitor.current();
    }

    private void goLive() {
        monitor.onConnectionStateChanged(ConnectionState.CONNECTING);
        monitor.onConnectionStateChanged(ConnectionState.ONLINE);
        monitor.onSynced();
    }

    @Test
    @DisplayName("[FR-UI-07] Live shows the time of the last applied snapshot")
    void liveShowsSyncedTime() {
        monitor.onConnectionStateChanged(ConnectionState.CONNECTING);
        assertThat(now().kind).isEqualTo(SyncStatus.Kind.CONNECTING);
        scheduler.advance(1_234);
        monitor.onConnectionStateChanged(ConnectionState.ONLINE);
        monitor.onSynced();
        assertThat(now().kind).isEqualTo(SyncStatus.Kind.LIVE);
        assertThat(now().lastSyncedAtMs).isEqualTo(T0 + 1_234);
        assertThat(now().stale).isFalse();
        assertThat(now().nextRetryInMs).isEqualTo(-1);
        assertThat(scheduler.pendingCount()).as("nothing ticks while live").isZero();
    }

    @Test
    @DisplayName("[NFR-REL-02] Reconnecting shows the attempt and a 1 s countdown to the next retry")
    void reconnectingCountdown() {
        goLive();
        monitor.onConnectionStateChanged(ConnectionState.RECONNECTING);
        monitor.onRetryScheduled(3, 4_000);
        SyncStatus s = now();
        assertThat(s.kind).isEqualTo(SyncStatus.Kind.RECONNECTING);
        assertThat(s.attempt).isEqualTo(3);
        assertThat(s.nextRetryInMs).isEqualTo(4_000);
        scheduler.advance(1_000);
        assertThat(published.get(published.size() - 1).nextRetryInMs).isEqualTo(3_000);
        scheduler.advance(3_000);
        assertThat(now().nextRetryInMs).as("due: the attempt is running").isZero();
        assertThat(now().attempt).isEqualTo(3);
        monitor.onRetryScheduled(4, 8_000);
        assertThat(now().attempt).isEqualTo(4);
        assertThat(now().nextRetryInMs).isEqualTo(8_000);
        monitor.onConnectionStateChanged(ConnectionState.ONLINE);
        monitor.onSynced();
        assertThat(now().kind).isEqualTo(SyncStatus.Kind.LIVE);
        assertThat(now().attempt).isZero();
        assertThat(now().nextRetryInMs).isEqualTo(-1);
    }

    @Test
    @DisplayName("[FR-UI-07] data is marked stale 10 s after the connection was lost, not before")
    void staleAfterTenSeconds() {
        goLive();
        monitor.onConnectionStateChanged(ConnectionState.RECONNECTING);
        monitor.onRetryScheduled(1, 30_000);
        scheduler.advance(9_999);
        assertThat(now().stale).isFalse();
        scheduler.advance(1);
        assertThat(now().stale).isTrue();
        assertThat(published.get(published.size() - 1).stale).as("published by the timer, not only on demand").isTrue();
        monitor.onConnectionStateChanged(ConnectionState.ONLINE);
        monitor.onSynced();
        assertThat(now().stale).isFalse();
    }

    @Test
    @DisplayName("[FR-UI-07] never-synced data is not marked stale; a first connect is Connecting")
    void neverSyncedIsNotStale() {
        monitor.onConnectionStateChanged(ConnectionState.CONNECTING);
        monitor.onConnectionStateChanged(ConnectionState.RECONNECTING);
        monitor.onRetryScheduled(1, 500);
        scheduler.advance(60_000);
        assertThat(now().stale).isFalse();
    }

    @Test
    @DisplayName("[NFR-REL-02] no network (hint) shows Offline while retries continue; it clears when the network returns")
    void offlineHint() {
        goLive();
        monitor.networkHint(false);
        assertThat(now().kind).as("a live socket wins over the hint (hotspot host)").isEqualTo(SyncStatus.Kind.LIVE);
        monitor.onConnectionStateChanged(ConnectionState.RECONNECTING);
        monitor.onRetryScheduled(2, 1_000);
        assertThat(now().kind).isEqualTo(SyncStatus.Kind.OFFLINE);
        assertThat(now().networkMissing).isTrue();
        assertThat(now().nextRetryInMs).isEqualTo(1_000);
        monitor.networkHint(true);
        assertThat(now().kind).isEqualTo(SyncStatus.Kind.RECONNECTING);
    }

    @Test
    @DisplayName("[NFR-REL-02] a stopped client (background) is Offline with nothing scheduled")
    void stoppedIsOffline() {
        goLive();
        monitor.onConnectionStateChanged(ConnectionState.RECONNECTING);
        monitor.onRetryScheduled(1, 500);
        monitor.onConnectionStateChanged(ConnectionState.OFFLINE);
        assertThat(now().kind).isEqualTo(SyncStatus.Kind.OFFLINE);
        assertThat(now().nextRetryInMs).isEqualTo(-1);
        assertThat(now().attempt).isZero();
    }

    @Test
    @DisplayName("[FR-RT-05] a resync after a restart or a gap shows a notice that expires after 6 s")
    void resyncNotice() {
        goLive();
        monitor.onResynced(RealtimeClient.ResyncReason.HUB_RESTARTED);
        assertThat(now().notice).isEqualTo(SyncStatus.Notice.HUB_RESTARTED);
        scheduler.advance(5_999);
        assertThat(now().notice).isNotNull();
        monitor.onResynced(RealtimeClient.ResyncReason.MISSED_UPDATES);
        assertThat(now().notice).isEqualTo(SyncStatus.Notice.MISSED_UPDATES);
        scheduler.advance(5_999);
        assertThat(now().notice).as("a new notice restarts the timer").isNotNull();
        scheduler.advance(1);
        assertThat(now().notice).isNull();
        assertThat(published.get(published.size() - 1).notice).isNull();
    }

    @Test
    @DisplayName("[NFR-SEC-01] 4001 is Signed out with the hub's reason; nothing ticks")
    void signedOutWithReason() {
        goLive();
        monitor.onConnectionStateChanged(ConnectionState.RECONNECTING);
        monitor.onRetryScheduled(1, 5_000);
        monitor.onSignedOut("session revoked");
        monitor.onConnectionStateChanged(ConnectionState.UNAUTHENTICATED);
        SyncStatus s = now();
        assertThat(s.kind).isEqualTo(SyncStatus.Kind.SIGNED_OUT);
        assertThat(s.signedOutReason).isEqualTo("session revoked");
        assertThat(s.nextRetryInMs).isEqualTo(-1);
        assertThat(scheduler.pendingCount()).isZero();
    }

    @Test
    @DisplayName("[FR-UI-07] only changes are published; reset forgets everything")
    void publishesChangesOnlyAndResets() {
        goLive();
        int n = published.size();
        monitor.onConnectionStateChanged(ConnectionState.ONLINE);
        assertThat(published).hasSize(n);
        monitor.reset();
        assertThat(now()).isEqualTo(SyncStatus.offline());
        assertThat(scheduler.pendingCount()).isZero();
    }

    @Test
    @DisplayName("[FR-UI-07] wired to a real RealtimeClient listener list: the state machine follows the client's callbacks")
    void listenerContract() {
        RealtimeClient.Listener l = monitor; // the monitor is a plain RealtimeClient.Listener
        l.onConnectionStateChanged(ConnectionState.CONNECTING);
        l.onConnectionStateChanged(ConnectionState.ONLINE);
        l.onSynced();
        l.onResynced(RealtimeClient.ResyncReason.MISSED_UPDATES);
        assertThat(now().kind).isEqualTo(SyncStatus.Kind.LIVE);
        assertThat(now().notice).isEqualTo(SyncStatus.Notice.MISSED_UPDATES);
    }
}
