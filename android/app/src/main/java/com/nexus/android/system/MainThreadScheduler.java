package com.nexus.android.system;

import android.os.Handler;
import android.os.Looper;
import com.nexus.core.Scheduler;

/** {@link Scheduler} on the main looper (used for UI-lifecycle timers). */
public final class MainThreadScheduler implements Scheduler {
    private final Handler handler = new Handler(Looper.getMainLooper());

    @Override
    public Cancellable schedule(Runnable task, long delayMs) {
        handler.postDelayed(task, delayMs);
        return () -> handler.removeCallbacks(task);
    }
}
