package com.nexus.core.it;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import com.nexus.core.ConnectionState;
import com.nexus.core.IdempotencyKeys;
import com.nexus.core.RealtimeClient;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.CommandRequest;
import com.nexus.core.dto.Device;
import com.nexus.core.testing.Await;
import java.time.Duration;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * The Java half of the G9 cross-client test (AC7). HAR-002 drives the web side; keep this protocol:
 * <ol>
 *   <li>connect realtime (Bearer) and wait for ONLINE;</li>
 *   <li>wait up to 20 s for device {@code -PnexusCrossDevice}'s reported {@code power} to be
 *       {@code true} (the browser turns it on);</li>
 *   <li>send {@code set power=false} with an idempotency key; assert it succeeds;</li>
 *   <li>assert the realtime update ({@code power=false}) reaches this client's DeviceStore.</li>
 * </ol>
 * Runs only when {@code -PnexusCrossDevice=<deviceId>} is given.
 */
class CrossClientIT {
    private static final Duration WAIT_FOR_WEB = Duration.ofSeconds(20);
    private static final Duration REALTIME = Duration.ofSeconds(10);

    @Test
    @DisplayName("[FR-UI-06] cross-client: web turns power on -> Java sees it; Java turns it off with a key -> update arrives")
    void crossClient() throws Exception {
        Hub.require();
        assumeTrue(!Hub.CROSS_DEVICE.isBlank(), "nexusCrossDevice not set: CrossClientIT runs only from the G9 harness");
        String deviceId = Hub.CROSS_DEVICE;
        try (Hub.Session session = Hub.login()) {
            RealtimeClient rt = session.realtime();
            rt.start();
            Await.until("realtime online", REALTIME, () -> rt.state() == ConnectionState.ONLINE);

            Await.until("device " + deviceId + " reports power=true (set from the web)", WAIT_FOR_WEB,
                    () -> Boolean.TRUE.equals(power(session, deviceId)));

            String key = IdempotencyKeys.newKey();
            CommandRecord r = session.api.submitCommand(deviceId, CommandRequest.set("power", false).withIdempotencyKey(key));
            assertThat(r.status).isEqualTo("succeeded");
            assertThat(r.idempotencyKey).isEqualTo(key);

            Await.until("realtime update power=false", REALTIME, () -> Boolean.FALSE.equals(power(session, deviceId)));
            assertThat(rt.state()).isEqualTo(ConnectionState.ONLINE);
        }
    }

    private static Object power(Hub.Session session, String deviceId) {
        Device d = session.store.snapshot().device(deviceId);
        return d == null || d.state == null || d.state.reported == null ? null : d.state.reported.get("power");
    }
}
