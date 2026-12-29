package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class ReconnectPolicyTest {
    @Test
    @DisplayName("[FR-RT-03] backoff starts at 0.5 s and doubles to a 30 s cap (no jitter at the midpoint)")
    void sequence() {
        ReconnectPolicy p = new ReconnectPolicy(() -> 0.5);
        List<Long> delays = new ArrayList<>();
        for (int i = 0; i < 10; i++) delays.add(p.nextDelayMs());
        assertThat(delays).containsExactly(500L, 1000L, 2000L, 4000L, 8000L, 16000L, 30000L, 30000L, 30000L, 30000L);
        assertThat(p.attempts()).isEqualTo(10);
    }

    @Test
    @DisplayName("[FR-RT-03] jitter stays within ±20% and never exceeds the cap")
    void jitterBounds() {
        ReconnectPolicy low = new ReconnectPolicy(() -> 0.0);
        ReconnectPolicy high = new ReconnectPolicy(() -> 0.999999);
        assertThat(low.nextDelayMs()).isEqualTo(400L);
        assertThat(high.nextDelayMs()).isEqualTo(600L);
        Random r = new Random(42);
        for (int run = 0; run < 200; run++) {
            ReconnectPolicy p = new ReconnectPolicy(r::nextDouble);
            for (int i = 0; i < 12; i++) {
                long base = ReconnectPolicy.baseDelayMs(i);
                long d = p.nextDelayMs();
                assertThat(d).isBetween(Math.round(base * 0.8), Math.min(30_000L, Math.round(base * 1.2)));
            }
        }
    }

    @Test
    @DisplayName("[FR-RT-03] reset after a successful connection restarts at 0.5 s")
    void reset() {
        ReconnectPolicy p = new ReconnectPolicy(() -> 0.5);
        p.nextDelayMs();
        p.nextDelayMs();
        p.nextDelayMs();
        p.reset();
        assertThat(p.nextDelayMs()).isEqualTo(500L);
    }

    @Test
    @DisplayName("[FR-RT-03] many failures never overflow the delay")
    void noOverflow() {
        ReconnectPolicy p = new ReconnectPolicy(() -> 0.5);
        for (int i = 0; i < 1000; i++) assertThat(p.nextDelayMs()).isBetween(1L, 30_000L);
    }
}
