package com.nexus.android.system;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.nexus.android.testing.FakeRepository;
import com.nexus.core.Scheduler;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.shadows.ShadowNetwork;

@RunWith(AndroidJUnit4.class)
public class LifecycleAndNetworkTest {
    /** Manual scheduler: tasks run only when the test says so. */
    private static final class ManualScheduler implements Scheduler {
        final List<Runnable> tasks = new ArrayList<>();
        final List<Long> delays = new ArrayList<>();

        @Override
        public Cancellable schedule(Runnable task, long delayMs) {
            tasks.add(task);
            delays.add(delayMs);
            return () -> tasks.remove(task);
        }

        void runAll() {
            for (Runnable r : new ArrayList<>(tasks)) {
                tasks.remove(r);
                r.run();
            }
        }
    }

    @Test
    public void FR_RT_03_backgroundForThirtySecondsDisconnectsAndResumeReconnects() {
        FakeRepository repo = new FakeRepository();
        ManualScheduler scheduler = new ManualScheduler();
        ForegroundTracker tracker = new ForegroundTracker(() -> repo, scheduler);
        Activity a = Robolectric.buildActivity(Activity.class).get();
        Activity b = Robolectric.buildActivity(Activity.class).get();

        tracker.onActivityStarted(a);
        assertEquals(List.of("foreground true", "startRealtime"), repo.calls);
        tracker.onActivityStarted(b); // navigating between screens
        tracker.onActivityStopped(a);
        assertTrue(scheduler.tasks.isEmpty());

        tracker.onActivityStopped(b); // app backgrounded: retries stop at once, the socket after the grace
        assertEquals(List.of("foreground true", "startRealtime", "foreground false"), repo.calls);
        assertEquals(List.of(ForegroundTracker.BACKGROUND_GRACE_MS), scheduler.delays);
        scheduler.runAll();
        assertEquals(List.of("foreground true", "startRealtime", "foreground false", "stopRealtime"), repo.calls);

        tracker.onActivityStarted(a); // foreground again: reconnect at once
        assertEquals(List.of("foreground true", "startRealtime"), repo.calls.subList(repo.calls.size() - 2, repo.calls.size()));
    }

    @Test
    public void FR_RT_03_quickReturnKeepsTheConnection() {
        FakeRepository repo = new FakeRepository();
        ManualScheduler scheduler = new ManualScheduler();
        ForegroundTracker tracker = new ForegroundTracker(() -> repo, scheduler);
        Activity a = Robolectric.buildActivity(Activity.class).get();
        tracker.onActivityStarted(a);
        tracker.onActivityStopped(a);
        tracker.onActivityStarted(a); // back within the grace period: pending stop is cancelled
        scheduler.runAll();
        assertFalse(repo.calls.contains("stopRealtime"));
    }

    @Test
    public void SRS_8_2_networkCallbackTriggersReconnectAndOffline() {
        FakeRepository repo = new FakeRepository();
        NetworkMonitor monitor = new NetworkMonitor(() -> repo);
        ConnectivityManager cm = ApplicationProvider.<Context>getApplicationContext().getSystemService(ConnectivityManager.class);
        monitor.register(cm);
        Network network = ShadowNetwork.newInstance(1);
        monitor.onAvailable(network);
        monitor.onLost(network);
        assertEquals(List.of("networkAvailable", "networkLost"), repo.calls);
    }
}
