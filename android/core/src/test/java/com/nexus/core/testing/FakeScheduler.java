package com.nexus.core.testing;

import com.nexus.core.Scheduler;
import java.util.ArrayList;
import java.util.List;

/** Manual-time {@link Scheduler}: tasks run only inside {@link #advance(long)}, never by real sleeps. */
public final class FakeScheduler implements Scheduler {
    private static final class Task {
        final long due;
        final long seq;
        final long delay;
        final Runnable run;
        boolean cancelled;

        Task(long due, long seq, long delay, Runnable run) {
            this.due = due;
            this.seq = seq;
            this.delay = delay;
            this.run = run;
        }
    }

    private final List<Task> tasks = new ArrayList<>();
    private long now;
    private long seq;

    @Override
    public synchronized Cancellable schedule(Runnable task, long delayMs) {
        Task t = new Task(now + delayMs, seq++, delayMs, task);
        tasks.add(t);
        return () -> {
            synchronized (FakeScheduler.this) {
                t.cancelled = true;
                tasks.remove(t);
            }
        };
    }

    /** Moves the clock forward, running every task that falls due, in due order. */
    public void advance(long ms) {
        long target;
        synchronized (this) {
            target = now + ms;
        }
        while (true) {
            Task next;
            synchronized (this) {
                next = null;
                for (Task t : tasks) {
                    if (t.due <= target && (next == null || t.due < next.due || (t.due == next.due && t.seq < next.seq))) next = t;
                }
                if (next == null) {
                    now = target;
                    return;
                }
                tasks.remove(next);
                now = Math.max(now, next.due);
            }
            // Run outside the scheduler lock: tasks take the client's lock, which may call schedule().
            if (!next.cancelled) next.run.run();
        }
    }

    public synchronized long now() {
        return now;
    }

    /** Delays (as requested) of the tasks still pending. */
    public synchronized List<Long> pendingDelays() {
        List<Long> out = new ArrayList<>();
        for (Task t : tasks) out.add(t.delay);
        return out;
    }

    /** Absolute due times of the tasks still pending. */
    public synchronized List<Long> pendingDueTimes() {
        List<Long> out = new ArrayList<>();
        for (Task t : tasks) out.add(t.due);
        return out;
    }

    public synchronized int pendingCount() {
        return tasks.size();
    }
}
