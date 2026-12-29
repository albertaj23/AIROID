package com.nexus.core;

import java.util.function.DoubleSupplier;

/**
 * Reconnect backoff (ADR-0004 step 1): 0.5 s, doubling up to a 30 s cap, with ±20% jitter.
 * {@link #reset()} after a successful resync starts the sequence again. The random source is
 * injected (values in [0, 1)) so tests are deterministic. Not thread-safe; callers synchronize.
 */
public final class ReconnectPolicy {
    public static final long INITIAL_DELAY_MS = 500;
    public static final long MAX_DELAY_MS = 30_000;
    public static final double JITTER = 0.2;

    private final DoubleSupplier random;
    private int attempt;

    public ReconnectPolicy(DoubleSupplier random) {
        this.random = random;
    }

    /** The delay before the next attempt; each call advances the sequence. */
    public long nextDelayMs() {
        long base = baseDelayMs(attempt);
        if (attempt < 31) attempt++;
        double factor = 1.0 + (random.getAsDouble() * 2.0 - 1.0) * JITTER;
        long jittered = Math.round(base * factor);
        // The cap is a hard ceiling: jitter can only shorten a delay that is already at the cap.
        return Math.max(0, Math.min(MAX_DELAY_MS, jittered));
    }

    /** Un-jittered delay for the n-th attempt (0-based). */
    public static long baseDelayMs(int attempt) {
        if (attempt >= 16) return MAX_DELAY_MS; // avoid shift overflow; 500 << 6 already exceeds the cap
        return Math.min(MAX_DELAY_MS, INITIAL_DELAY_MS << attempt);
    }

    /** Number of delays handed out since the last reset. */
    public int attempts() {
        return attempt;
    }

    public void reset() {
        attempt = 0;
    }
}
