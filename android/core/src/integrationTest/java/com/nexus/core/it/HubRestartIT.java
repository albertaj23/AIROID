package com.nexus.core.it;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import com.nexus.core.ConnectionState;
import com.nexus.core.IdempotencyKeys;
import com.nexus.core.RealtimeClient;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.CommandRequest;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.DeviceState;
import com.nexus.core.testing.Await;
import com.nexus.core.ws.Payloads;
import java.time.Duration;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.stream.Collectors;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * TST-001: :core against a REAL hub restart (new bootId) announced with a 1001 shutdown. AND-003
 * only covered this against MockWebServer. The harness drives the hub
 * ({@code harness/tests/chaos/android-restart.chaos.ts}); keep this protocol:
 * <ol>
 *   <li>harness: starts a hub, creates a simulated light ({@code -PnexusCrossDevice}), runs this
 *       class only, with {@code NEXUS_IT_RESTART_DRIVER=1} in the environment;</li>
 *   <li>Java: signs in (Bearer), starts the production {@link RealtimeClient}, waits for ONLINE
 *       and the light in its DeviceStore, then sends {@code set brightness=11} (READY);</li>
 *   <li>harness: sees brightness 11, restarts the hub with SIGTERM ({@code server:status
 *       shutting_down}, close 1001) on the same port and data dir, then sets
 *       {@code brightness=77} (AFTER_RESTART);</li>
 *   <li>Java: waits until the client is ONLINE again on a NEW bootId, saw {@code shutting_down}
 *       and RECONNECTING, dropped its cache, and its store shows brightness 77 at the hub's
 *       current version (snapshot or event, whichever came first); exits 0.</li>
 * </ol>
 * Without {@code NEXUS_IT_RESTART_DRIVER=1} it is skipped: nothing would restart the hub.
 */
class HubRestartIT {
    static final long READY = 11;
    static final long AFTER_RESTART = 77;
    private static final Duration REALTIME = Duration.ofSeconds(10);
    /** The harness restarts the hub (a few seconds), then the client's backoff (0.5 s doubling). */
    private static final Duration RESTART = Duration.ofSeconds(60);

    @Test
    @DisplayName("[FR-RT-03][FR-RT-04][NFR-REL-02] a real hub restart (1001, new bootId): RealtimeClient reconnects, drops its cache and resyncs")
    void hubRestart() throws Exception {
        Hub.require();
        assumeTrue("1".equals(System.getenv("NEXUS_IT_RESTART_DRIVER")),
                "NEXUS_IT_RESTART_DRIVER not set: HubRestartIT runs only from the TST-001 chaos harness");
        assumeTrue(!Hub.CROSS_DEVICE.isBlank(), "nexusCrossDevice (the light) not set");
        String deviceId = Hub.CROSS_DEVICE;

        try (Hub.Session session = Hub.login()) {
            List<ConnectionState> states = new CopyOnWriteArrayList<>();
            List<String> serverStatuses = new CopyOnWriteArrayList<>();
            List<Integer> storeSizes = new CopyOnWriteArrayList<>();
            RealtimeClient rt = session.realtime();
            rt.addListener(new RealtimeClient.Listener() {
                @Override
                public void onConnectionStateChanged(ConnectionState state) {
                    states.add(state);
                }

                @Override
                public void onServerStatus(Payloads.Status status) {
                    serverStatuses.add(status.status);
                }
            });
            session.store.addListener(s -> storeSizes.add(s.devices.size()));
            rt.start();
            Await.until("realtime online", REALTIME, () -> rt.state() == ConnectionState.ONLINE);
            Await.until("the light in the store", REALTIME, () -> session.store.snapshot().device(deviceId) != null);
            String bootBefore = rt.bootId();
            assertThat(bootBefore).isNotBlank();

            // READY: the harness restarts the hub once it sees this value.
            int sizesBefore = storeSizes.size();
            CommandRecord ready = session.api.submitCommand(deviceId,
                    CommandRequest.set("brightness", READY).withIdempotencyKey(IdempotencyKeys.newKey()));
            assertThat(ready.status).isEqualTo("succeeded");

            Await.until("online again on a new bootId with brightness " + AFTER_RESTART, RESTART,
                    () -> rt.state() == ConnectionState.ONLINE
                            && !Objects.equals(rt.bootId(), bootBefore)
                            && Long.valueOf(AFTER_RESTART).equals(brightness(session, deviceId)));

            assertThat(serverStatuses).as("server:status before the 1001 close").contains("shutting_down");
            assertThat(states).as("dropped, retried, back").containsSubsequence(
                    ConnectionState.RECONNECTING, ConnectionState.ONLINE);
            assertThat(storeSizes.subList(sizesBefore, storeSizes.size()))
                    .as("the cache was dropped for the new bootId").contains(0);

            // Converged: the store holds the hub's current state, at its version, for every device.
            DeviceState hub = session.api.getDeviceState(deviceId);
            Await.until("store at the hub's version", REALTIME, () -> {
                Device d = session.store.snapshot().device(deviceId);
                return d != null && d.state != null && d.state.version == hub.version;
            });
            Device mine = session.store.snapshot().device(deviceId);
            assertThat(mine.state.reported).isEqualTo(hub.reported);
            assertThat(mine.state.desired).isEqualTo(hub.desired);
            List<String> hubIds = session.api.listDevicesWithState().stream().map(d -> d.id).sorted().collect(Collectors.toList());
            List<String> myIds = session.store.snapshot().devices.stream().map(d -> d.id).sorted().collect(Collectors.toList());
            assertThat(myIds).isEqualTo(hubIds);

            // Live on the new boot: a command's update arrives as an event.
            session.api.submitCommand(deviceId, CommandRequest.set("brightness", 12L));
            Await.until("event after the restart", REALTIME, () -> Long.valueOf(12).equals(brightness(session, deviceId)));
            assertThat(rt.state()).isEqualTo(ConnectionState.ONLINE);
        }
    }

    private static Long brightness(Hub.Session session, String deviceId) {
        Device d = session.store.snapshot().device(deviceId);
        if (d == null || d.state == null || d.state.reported == null) return null;
        return d.state.reported.get("brightness") instanceof Number n ? n.longValue() : null;
    }
}
