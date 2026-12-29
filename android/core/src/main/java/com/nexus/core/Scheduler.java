package com.nexus.core;

/**
 * Delayed task execution, injected so reconnect backoff and heartbeat timeouts can be driven by a
 * fake clock in tests (no real sleeps). {@link ExecutorScheduler} is the production implementation.
 */
public interface Scheduler {
    /** Runs {@code task} once after {@code delayMs}; the returned handle cancels it if not yet run. */
    Cancellable schedule(Runnable task, long delayMs);

    /** A scheduled task that can be cancelled. Cancelling twice, or after it ran, is a no-op. */
    interface Cancellable {
        void cancel();
    }
}
