package com.nexus.core.it;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.nexus.core.ApiClient;
import com.nexus.core.ConnectionState;
import com.nexus.core.IdempotencyKeys;
import com.nexus.core.NexusApiException;
import com.nexus.core.NexusException;
import com.nexus.core.RealtimeClient;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.CommandRequest;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.DiscoveryCandidate;
import com.nexus.core.dto.CandidateListResponse;
import com.nexus.core.dto.ScanRequest;
import com.nexus.core.dto.SimulatorProfile;
import com.nexus.core.dto.CreateDeviceRequest;
import com.nexus.core.present.DeviceForms;
import com.nexus.core.testing.Await;
import java.time.Duration;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** :core against a real hub: login, list, commands with idempotency, realtime, resync (G9). */
class NexusIT {
    private static final Duration REALTIME = Duration.ofSeconds(10);

    private Hub.Session session;
    private final List<String> created = new CopyOnWriteArrayList<>();

    @BeforeEach
    void setUp() throws NexusException {
        Hub.require();
        session = Hub.login();
    }

    @AfterEach
    void tearDown() {
        if (session == null) return;
        for (String id : created) {
            try {
                session.api.deleteDevice(id);
            } catch (NexusException ignored) {
                // Already gone.
            }
        }
        session.close();
    }

    private Device createLight(String name) throws NexusException {
        SimulatorProfile light = session.api.simulatorProfiles().items.stream()
                .filter(p -> "light".equals(p.profile)).findFirst().orElseThrow();
        CreateDeviceRequest body = DeviceForms.fromProfile(light, name);
        Device d = session.api.createDevice(body);
        created.add(d.id);
        return d;
    }

    private static String uniqueName(String prefix) {
        return prefix + " " + UUID.randomUUID().toString().substring(0, 8);
    }

    @Test
    @DisplayName("[FR-AUTH-01] Bearer login, /auth/me, and a wrong password is a 401")
    void login() throws Exception {
        assertThat(session.token.get()).isNotBlank();
        assertThat(session.api.me().user.username).isEqualTo(Hub.USER);
        ApiClient anonymous = new ApiClient(Hub.config(), hub -> null, ApiClient.defaultHttpClient());
        NexusApiException e = catchThrowableOfType(NexusApiException.class,
                () -> anonymous.login(com.nexus.core.dto.LoginRequest.android(Hub.USER, "wrong-" + UUID.randomUUID())));
        assertThat(e.status()).isEqualTo(401);
        NexusApiException noToken = catchThrowableOfType(NexusApiException.class, anonymous::listDevicesWithState);
        assertThat(noToken.isUnauthenticated()).isTrue();
    }

    @Test
    @DisplayName("[FR-DEV-01] list devices with state, including a newly created simulated light")
    void listDevices() throws Exception {
        Device d = createLight(uniqueName("IT list"));
        List<Device> devices = session.api.listDevicesWithState();
        Device listed = devices.stream().filter(x -> x.id.equals(d.id)).findFirst().orElseThrow();
        assertThat(listed.state).isNotNull();
        assertThat(listed.capabilities).extracting(c -> c.name).contains("power", "brightness");
        assertThat(listed.capabilities).allSatisfy(c -> assertThat(c.isSupported()).isTrue());
    }

    @Test
    @DisplayName("[FR-CMD-01] idempotency: same key twice runs once; same key, other payload is 409 with the original id")
    void idempotentCommands() throws Exception {
        Device d = createLight(uniqueName("IT idem"));
        String key = IdempotencyKeys.newKey();
        CommandRecord first = session.api.submitCommand(d.id, CommandRequest.toggle("power").withIdempotencyKey(key));
        assertThat(first.status).isEqualTo("succeeded");
        assertThat(first.idempotencyKey).isEqualTo(key);
        Object afterFirst = session.api.getDeviceState(d.id).reported.get("power");

        CommandRecord retry = session.api.submitCommand(d.id, CommandRequest.toggle("power").withIdempotencyKey(key));
        assertThat(retry.id).as("the retry returns the same command").isEqualTo(first.id);
        assertThat(session.api.getDeviceState(d.id).reported.get("power"))
                .as("a toggle replayed with the same key does not flip twice").isEqualTo(afterFirst);

        NexusApiException conflict = catchThrowableOfType(NexusApiException.class,
                () -> session.api.submitCommand(d.id, CommandRequest.set("brightness", 10L).withIdempotencyKey(key)));
        assertThat(conflict.status()).isEqualTo(409);
        assertThat(conflict.isConflict()).isTrue();
        assertThat(conflict.details()).containsEntry("commandId", first.id);

        CommandRecord fresh = session.api.submitCommand(d.id, CommandRequest.toggle("power"));
        assertThat(fresh.id).as("a new user action gets a new key").isNotEqualTo(first.id);
        assertThat(fresh.idempotencyKey).isNotEqualTo(key).matches(IdempotencyKeys.PATTERN);
        long withKey = session.api.listDeviceCommands(d.id, 50, null).items.stream()
                .filter(c -> key.equals(c.idempotencyKey)).count();
        assertThat(withKey).as("one stored command for the key").isEqualTo(1);
    }

    @Test
    @DisplayName("[FR-RT-02] realtime: hello, subscribe, snapshot, then a command's update arrives in the store")
    void realtimeUpdate() throws Exception {
        Device d = createLight(uniqueName("IT realtime"));
        List<CommandRecord> results = new CopyOnWriteArrayList<>();
        RealtimeClient rt = session.realtime();
        rt.addListener(new RealtimeClient.Listener() {
            @Override
            public void onConnectionStateChanged(ConnectionState state) {}

            @Override
            public void onCommandResult(CommandRecord command) {
                results.add(command);
            }
        });
        rt.start();
        Await.until("online", REALTIME, () -> rt.state() == ConnectionState.ONLINE);
        assertThat(rt.bootId()).isNotBlank();
        Await.until("snapshot has the device", REALTIME, () -> session.store.snapshot().device(d.id) != null);

        long target = 37;
        CommandRecord r = session.api.submitCommand(d.id, CommandRequest.set("brightness", target));
        assertThat(r.status).isEqualTo("succeeded");
        Await.until("device:updated in the store", REALTIME, () -> {
            Device s = session.store.snapshot().device(d.id);
            return s != null && s.state != null && s.state.reported != null
                    && s.state.reported.get("brightness") instanceof Number n && n.longValue() == target;
        });
        Await.until("command:result delivered", REALTIME, () -> results.stream().anyMatch(c -> c.id.equals(r.id)));

        String renamed = uniqueName("IT renamed");
        session.api.updateDevice(d.id, DeviceForms.update(d.name, d.type, d.metadata, renamed, d.type, d.metadata));
        Await.until("device:changed in the store", REALTIME,
                () -> renamed.equals(Objects.requireNonNull(session.store.snapshot().device(d.id)).name));
        assertThat(rt.state()).isEqualTo(ConnectionState.ONLINE);
    }

    @Test
    @DisplayName("[FR-RT-04] resync: changes made while disconnected are merged after reconnecting (same bootId)")
    void resyncAfterReconnect() throws Exception {
        Device d = createLight(uniqueName("IT resync"));
        RealtimeClient rt = session.realtime();
        rt.start();
        Await.until("online", REALTIME, () -> rt.state() == ConnectionState.ONLINE);
        String boot = rt.bootId();
        rt.stop();

        session.api.submitCommand(d.id, CommandRequest.set("brightness", 61L)); // while offline
        Device gone = createLight(uniqueName("IT resync new"));
        long version = session.api.getDeviceState(d.id).version;

        rt.start();
        Await.until("online again", REALTIME, () -> rt.state() == ConnectionState.ONLINE);
        assertThat(rt.bootId()).isEqualTo(boot);
        Await.until("snapshot merged", REALTIME, () -> {
            Device s = session.store.snapshot().device(d.id);
            return s != null && s.state != null && s.state.version >= version
                    && session.store.snapshot().device(gone.id) != null;
        });
        assertThat(((Number) session.store.snapshot().device(d.id).state.reported.get("brightness")).longValue()).isEqualTo(61L);

        session.api.deleteDevice(gone.id);
        created.remove(gone.id);
        Await.until("device:deleted in the store", REALTIME, () -> session.store.snapshot().device(gone.id) == null);
    }

    @Test
    @DisplayName("[FR-DISC-05] discovery: scan with {} lists candidates; approving one creates a device")
    void discovery() throws Exception {
        CandidateListResponse scanned = session.api.scanDiscovery(new ScanRequest());
        List<DiscoveryCandidate> pending = scanned.items.stream().filter(c -> "pending".equals(c.status)).toList();
        org.junit.jupiter.api.Assumptions.assumeFalse(pending.isEmpty(), "the hub offered no pending candidate");
        Device approved = session.api.approveCandidate(pending.get(0).id, new com.nexus.core.dto.ApproveCandidateRequest());
        created.add(approved.id);
        assertThat(session.api.getDevice(approved.id).name).isEqualTo(approved.name);
    }

    @Test
    @DisplayName("[FR-RT-03] an idle connection stays up across 3 heartbeat intervals (client:ping keeps it alive)")
    void idleConnectionSurvivesHeartbeats() throws Exception {
        List<ConnectionState> states = new CopyOnWriteArrayList<>();
        RealtimeClient rt = session.realtime();
        rt.start();
        Await.until("online", REALTIME, () -> rt.state() == ConnectionState.ONLINE);
        rt.addListener(new RealtimeClient.Listener() {
            @Override
            public void onConnectionStateChanged(ConnectionState state) {
                states.add(state);
            }
        });
        // Proving the ABSENCE of a drop needs a time window: 3 heartbeats (the hub drops after 2
        // silent ticks; OkHttp's REST read timeout is 15 s). Ends early if the connection drops.
        long window = 3 * rt.heartbeatMs() + 1_000;
        long end = System.nanoTime() + window * 1_000_000;
        Await.until("idle window passed or connection dropped", Duration.ofMillis(window + 5_000),
                () -> System.nanoTime() > end || rt.state() != ConnectionState.ONLINE);
        assertThat(rt.state()).isEqualTo(ConnectionState.ONLINE);
        assertThat(states).as("no reconnect while idle").containsOnly(ConnectionState.ONLINE);
    }

    @Test
    @DisplayName("[NFR-SEC-01] logging out closes the socket with 4001: the client goes UNAUTHENTICATED and does not retry")
    void logoutEndsRealtime() throws Exception {
        RealtimeClient rt = session.realtime();
        rt.start();
        Await.until("online", REALTIME, () -> rt.state() == ConnectionState.ONLINE);
        session.api.logout(); // the hub checks sessions on every heartbeat tick
        Await.until("UNAUTHENTICATED", Duration.ofMillis(2 * rt.heartbeatMs() + 5_000),
                () -> rt.state() == ConnectionState.UNAUTHENTICATED);
        NexusApiException e = catchThrowableOfType(NexusApiException.class, session.api::listDevicesWithState);
        assertThat(e.isUnauthenticated()).isTrue();
    }
}
