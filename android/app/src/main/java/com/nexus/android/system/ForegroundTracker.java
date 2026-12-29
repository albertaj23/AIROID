package com.nexus.android.system;

import android.app.Activity;
import android.app.Application;
import android.os.Bundle;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.nexus.android.repository.NexusRepository;
import com.nexus.core.Scheduler;
import java.util.function.Supplier;

/**
 * Keeps the realtime connection only while the app is used. When the last activity stops, retries
 * stop at once (a dropped socket is not retried in the background) and the socket itself is closed
 * after {@link #BACKGROUND_GRACE_MS} (a quick app switch keeps it). When an activity starts again,
 * it reconnects at once (and resyncs, ADR-0004).
 */
public final class ForegroundTracker implements Application.ActivityLifecycleCallbacks {
    public static final long BACKGROUND_GRACE_MS = 30_000;

    private final Supplier<NexusRepository> repository;
    private final Scheduler scheduler;
    private int started;
    private Scheduler.Cancellable pendingStop;

    public ForegroundTracker(Supplier<NexusRepository> repository, Scheduler scheduler) {
        this.repository = repository;
        this.scheduler = scheduler;
    }

    @Override
    public void onActivityStarted(@NonNull Activity activity) {
        if (started++ == 0) {
            if (pendingStop != null) pendingStop.cancel();
            pendingStop = null;
            NexusRepository repo = repository.get();
            repo.setForeground(true);
            repo.startRealtime();
        }
    }

    @Override
    public void onActivityStopped(@NonNull Activity activity) {
        if (started > 0 && --started == 0) {
            repository.get().setForeground(false);
            pendingStop = scheduler.schedule(() -> {
                pendingStop = null;
                if (started == 0) repository.get().stopRealtime();
            }, BACKGROUND_GRACE_MS);
        }
    }

    @Override
    public void onActivityCreated(@NonNull Activity activity, @Nullable Bundle savedInstanceState) {}

    @Override
    public void onActivityResumed(@NonNull Activity activity) {}

    @Override
    public void onActivityPaused(@NonNull Activity activity) {}

    @Override
    public void onActivitySaveInstanceState(@NonNull Activity activity, @NonNull Bundle outState) {}

    @Override
    public void onActivityDestroyed(@NonNull Activity activity) {}
}
