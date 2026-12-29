package com.nexus.core.it;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import com.nexus.core.ApiClient;
import com.nexus.core.ConnectionState;
import com.nexus.core.NexusApiException;
import com.nexus.core.RealtimeClient;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.CommandRequest;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.LoginResponse;
import com.nexus.core.dto.NetworkMembership;
import com.nexus.core.testing.Await;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * QA-003, the Java half of harness/e2e/cross/networks-cross.spec.ts (which starts the hub, drives
 * the web side and removes this member). Person C signs up with the Android core client, joins the
 * network with the code the web showed, controls its lamp, and loses it the moment they are removed.
 */
class CrossNetworksIT {
    private static final Duration REALTIME = Duration.ofSeconds(20);
    /** The browser side checks isolation before it removes this member. */
    private static final Duration UNTIL_REMOVED = Duration.ofSeconds(120);

    private static String env(String name) {
        return System.getenv().getOrDefault(name, "");
    }

    @Test
    @DisplayName("[FR-AUTH-01][FR-RT-02][NFR-SEC-01] Android signs up, joins by code, controls a lamp, is removed")
    void joinControlRemoved() throws Exception {
        String code = env("NEXUS_IT_JOIN_CODE");
        String lamp = env("NEXUS_IT_LAMP");
        String foreign = env("NEXUS_IT_OTHER_LAMP");
        assumeTrue(!Hub.URL.isBlank() && !code.isBlank(), "runs only from the QA-003 cross-client spec");

        AtomicReference<String> token = new AtomicReference<>();
        ApiClient api = Hub.client(token);
        LoginResponse account = api.signup(env("NEXUS_IT_MEMBER"), env("NEXUS_IT_MEMBER_PASSWORD"));
        token.set(account.token);
        assertThat(api.me().access.networks).isEmpty();
        assertThat(api.listDevicesWithState()).isEmpty();

        NetworkMembership joined = api.joinNetwork(code);
        assertThat(joined.status).isEqualTo("active");
        assertThat(api.listDevicesWithState()).extracting(d -> d.id).containsExactly(lamp);

        try (Hub.Session member = new Hub.Session(api, token)) {
            RealtimeClient realtime = member.realtime();
            realtime.start();
            Await.until("member online", REALTIME, () -> realtime.state() == ConnectionState.ONLINE);
            Await.until("sees the lamp", REALTIME, () -> member.store.snapshot().device(lamp) != null);
            assertThat(member.store.snapshot().devices).extracting(d -> d.id).containsExactly(lamp);
            NexusApiException hidden = catchThrowableOfType(NexusApiException.class, () -> api.getDevice(foreign));
            assertThat(hidden.isNotFound()).as("another network's lamp").isTrue();

            CommandRecord done = api.executeCommand(lamp, CommandRequest.set("power", true));
            assertThat(done.status).isEqualTo("succeeded");
            Await.until("own command arrives over realtime", REALTIME, () -> {
                Device d = member.store.snapshot().device(lamp);
                return d != null && d.state != null && Boolean.TRUE.equals(d.state.reported.get("power"));
            });

            Await.until("removed: the live store loses the lamp", UNTIL_REMOVED,
                    () -> member.store.snapshot().devices.isEmpty() && member.store.snapshot().groups.isEmpty());
            assertThat(realtime.state()).as("removed, not signed out").isEqualTo(ConnectionState.ONLINE);
            assertThat(api.me().access.networks).isEmpty();
            assertThat(api.listDevicesWithState()).isEmpty();
            NexusApiException gone = catchThrowableOfType(NexusApiException.class, () -> api.getDevice(lamp));
            assertThat(gone.isNotFound()).isTrue();
            NexusApiException refused = catchThrowableOfType(NexusApiException.class, () -> api.joinNetwork(code));
            assertThat(refused.isForbidden()).as("removal revoked the code").isTrue();
            assertThat(refused.getMessage()).isEqualTo("This code is not valid or has expired");
        }
    }
}
