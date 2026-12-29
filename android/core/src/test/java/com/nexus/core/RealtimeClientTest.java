package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.Group;
import com.nexus.core.testing.Await;
import com.nexus.core.testing.FakeScheduler;
import com.nexus.core.testing.Fixtures;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import mockwebserver3.Dispatcher;
import mockwebserver3.MockResponse;
import mockwebserver3.MockWebServer;
import mockwebserver3.RecordedRequest;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.ByteString;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * ADR-0004 reconnect algorithm against MockWebServer (REST + WebSocket upgrade), with responses
 * from the contract fixtures. Timers run on a {@link FakeScheduler}: no real sleeps.
 */
class RealtimeClientTest {
    private static final String BOOT_A = "boot_01JF8Z3W5Q9V2K7M4N6P8R0001";
    private static final String BOOT_B = "boot_01JF8Z3W5Q9V2K7M4N6P8R0002";
    private static final String LIGHT = "dev_01JF8Z3W5Q9V2K7M4N6P8R0001";

    private enum WsMode { UPGRADE, REJECT_401, FAIL_503 }

    /** Server side of one upgraded connection. */
    private static final class ServerSocket extends WebSocketListener {
        volatile WebSocket ws;
        final LinkedBlockingQueue<String> received = new LinkedBlockingQueue<>();
        final List<String> receivedTypes = new CopyOnWriteArrayList<>();

        @Override
        public void onOpen(WebSocket webSocket, okhttp3.Response response) {
            ws = webSocket;
        }

        @Override
        public void onMessage(WebSocket webSocket, String text) {
            received.add(text);
            receivedTypes.add(JsonParser.parseString(text).getAsJsonObject().get("type").getAsString());
        }

        @Override
        public void onClosing(WebSocket webSocket, int code, String reason) {
            webSocket.close(1000, null);
        }

        void send(String text) {
            assertThat(ws.send(text)).isTrue();
        }
    }

    private MockWebServer server;
    private final FakeScheduler scheduler = new FakeScheduler();
    private final DeviceStore store = new DeviceStore();
    private final List<String> log = Collections.synchronizedList(new ArrayList<>());
    private final LinkedBlockingQueue<ServerSocket> sockets = new LinkedBlockingQueue<>();
    private final List<RecordedRequest> upgrades = new CopyOnWriteArrayList<>();
    private final AtomicInteger snapshotRequests = new AtomicInteger();
    private final List<ConnectionState> states = new CopyOnWriteArrayList<>();
    private final List<CommandRecord> commandResults = new CopyOnWriteArrayList<>();
    private volatile WsMode wsMode = WsMode.UPGRADE;
    private volatile String devicesBody = Fixtures.json("DeviceListResponse.with_state");
    private volatile int devicesStatus = 200;
    private final String token = "test-" + UUID.randomUUID();
    private RealtimeClient client;

    @BeforeEach
    void setUp() throws IOException {
        server = new MockWebServer();
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                String target = request.getTarget();
                if (target.equals("/api/v1/ws")) {
                    upgrades.add(request);
                    switch (wsMode) {
                        case REJECT_401:
                            return json(401, "{\"error\":{\"code\":\"UNAUTHENTICATED\",\"message\":\"Invalid session\"}}");
                        case FAIL_503:
                            return json(503, "{}");
                        default:
                            ServerSocket s = new ServerSocket();
                            sockets.add(s);
                            return new MockResponse.Builder().webSocketUpgrade(s).build();
                    }
                }
                if (target.equals("/api/v1/devices?include=state")) {
                    snapshotRequests.incrementAndGet();
                    return devicesStatus == 200 ? json(200, devicesBody)
                            : json(devicesStatus, "{\"error\":{\"code\":\"UNAUTHENTICATED\",\"message\":\"Invalid session\"}}");
                }
                if (target.equals("/api/v1/groups")) return json(200, Fixtures.json("GroupListResponse.basic"));
                return json(404, "{\"error\":{\"code\":\"NOT_FOUND\",\"message\":\"no route\"}}");
            }
        });
        server.start();

        ServerConfig config = ServerConfig.of(server.getHostName(), server.getPort());
        ApiClient api = new ApiClient(config, () -> token);
        OkHttpClient http = new OkHttpClient();
        WebSocket.Factory recording = (request, listener) -> new RecordingSocket(http.newWebSocket(request, new CountingListener(listener)));
        RealtimeClient.SnapshotSource real = RealtimeClient.SnapshotSource.of(api);
        RealtimeClient.SnapshotSource source = new RealtimeClient.SnapshotSource() {
            @Override
            public List<Device> devices() throws NexusException {
                log.add("snapshot:devices");
                return real.devices();
            }

            @Override
            public List<Group> groups() throws NexusException {
                log.add("snapshot:groups");
                return real.groups();
            }
        };
        client = new RealtimeClient(recording, config.wsUrl(), () -> token, source, store,
                new ReconnectPolicy(() -> 0.5), scheduler, Runnable::run);
        client.addListener(new RealtimeClient.Listener() {
            @Override
            public void onConnectionStateChanged(ConnectionState state) {
                states.add(state);
            }

            @Override
            public void onCommandResult(CommandRecord command) {
                commandResults.add(command);
            }

            @Override
            public void onRetryScheduled(int attempt, long delayMs) {
                syncEvents.add("retry " + attempt + " " + delayMs);
            }

            @Override
            public void onSynced() {
                syncEvents.add("synced");
            }

            @Override
            public void onResynced(RealtimeClient.ResyncReason reason) {
                syncEvents.add("resynced " + reason);
            }

            @Override
            public void onSignedOut(String reason) {
                syncEvents.add("signedOut " + reason);
            }
        });
    }

    /** AND-004 sync-status callbacks, in order. */
    private final List<String> syncEvents = new CopyOnWriteArrayList<>();

    @AfterEach
    void tearDown() {
        client.stop();
        server.close();
    }

    /** Rejected upgrades the client has finished handling (its next retry is scheduled by then). */
    private final AtomicInteger handledFailures = new AtomicInteger();

    /** Delegates to the client's listener and counts failures once the client has handled them. */
    private final class CountingListener extends WebSocketListener {
        private final WebSocketListener delegate;

        CountingListener(WebSocketListener delegate) {
            this.delegate = delegate;
        }

        @Override
        public void onOpen(WebSocket webSocket, okhttp3.Response response) {
            delegate.onOpen(webSocket, response);
        }

        @Override
        public void onMessage(WebSocket webSocket, String text) {
            delegate.onMessage(webSocket, text);
        }

        @Override
        public void onClosing(WebSocket webSocket, int code, String reason) {
            delegate.onClosing(webSocket, code, reason);
        }

        @Override
        public void onClosed(WebSocket webSocket, int code, String reason) {
            delegate.onClosed(webSocket, code, reason);
        }

        @Override
        public void onFailure(WebSocket webSocket, Throwable t, okhttp3.Response response) {
            delegate.onFailure(webSocket, t, response);
            // Only rejected upgrades (an HTTP response): a replaced socket's late I/O error is ignored by the client.
            if (response != null) handledFailures.incrementAndGet();
        }
    }

    /** Records what the client sends, in program order with the snapshot calls. */
    private final class RecordingSocket implements WebSocket {
        private final WebSocket delegate;

        RecordingSocket(WebSocket delegate) {
            this.delegate = delegate;
        }

        @Override
        public Request request() {
            return delegate.request();
        }

        @Override
        public long queueSize() {
            return delegate.queueSize();
        }

        @Override
        public boolean send(String text) {
            log.add("send:" + JsonParser.parseString(text).getAsJsonObject().get("type").getAsString());
            return delegate.send(text);
        }

        @Override
        public boolean send(ByteString bytes) {
            return delegate.send(bytes);
        }

        @Override
        public boolean close(int code, String reason) {
            return delegate.close(code, reason);
        }

        @Override
        public void cancel() {
            delegate.cancel();
        }
    }

    // ------------------------------------------------------------------ helpers

    private static MockResponse json(int code, String body) {
        return new MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body).build();
    }

    private static String message(String fixture, long seq, String bootId) {
        JsonObject o = JsonParser.parseString(Fixtures.json(fixture)).getAsJsonObject();
        o.addProperty("seq", seq);
        o.addProperty("bootId", bootId);
        return o.toString();
    }

    private static String hello(String bootId, long heartbeatMs) {
        JsonObject o = JsonParser.parseString(message("ServerHello.basic", 1, bootId)).getAsJsonObject();
        o.getAsJsonObject("data").addProperty("heartbeatMs", heartbeatMs);
        return o.toString();
    }

    private static String stateUpdate(long seq, String bootId, long version, long brightness) {
        JsonObject o = JsonParser.parseString(message("DeviceUpdatedMessage.brightness", seq, bootId)).getAsJsonObject();
        JsonObject state = o.getAsJsonObject("data").getAsJsonObject("state");
        state.addProperty("version", version);
        state.getAsJsonObject("reported").addProperty("brightness", brightness);
        return o.toString();
    }

    private ServerSocket nextSocket() throws InterruptedException {
        ServerSocket s = sockets.poll(5, TimeUnit.SECONDS);
        assertThat(s).as("client opened a WebSocket").isNotNull();
        Await.until("server socket open", () -> s.ws != null);
        return s;
    }

    private void awaitState(ConnectionState expected) {
        Await.until("state " + expected + " (history " + states + ")", () -> client.state() == expected);
    }

    private long lightVersion() {
        Device d = store.snapshot().device(LIGHT);
        return d == null || d.state == null ? -1 : d.state.version;
    }

    /** Starts the client and completes the handshake with BOOT_A. */
    private ServerSocket connectOnline(String bootId, long heartbeatMs) throws InterruptedException {
        client.start();
        ServerSocket s = nextSocket();
        s.send(hello(bootId, heartbeatMs));
        awaitState(ConnectionState.ONLINE);
        return s;
    }

    // ------------------------------------------------------------------ tests

    @Test
    @DisplayName("[FR-RT-04] handshake: Bearer upgrade, wait for hello, subscribe BEFORE the snapshot, then ONLINE")
    void handshakeOrder() throws Exception {
        client.start();
        assertThat(client.state()).isEqualTo(ConnectionState.CONNECTING);
        ServerSocket s = nextSocket();
        assertThat(upgrades.get(0).getHeaders().get("Authorization")).isEqualTo("Bearer " + token);
        assertThat(log).as("nothing is sent or fetched before hello").isEmpty();
        assertThat(client.state()).isEqualTo(ConnectionState.CONNECTING);

        s.send(hello(BOOT_A, 15_000));
        awaitState(ConnectionState.ONLINE);
        assertThat(log).containsExactly("send:client:subscribe", "snapshot:devices", "snapshot:groups");
        String subscribe = s.received.poll(5, TimeUnit.SECONDS);
        assertThat(JsonParser.parseString(subscribe)).isEqualTo(JsonParser.parseString("{\"type\":\"client:subscribe\",\"data\":{\"scope\":\"all\"}}"));
        assertThat(snapshotRequests.get()).isEqualTo(1);
        assertThat(store.snapshot().devices).hasSize(2);
        assertThat(store.snapshot().groups).hasSize(2);
        assertThat(client.bootId()).isEqualTo(BOOT_A);
        assertThat(states).containsExactly(ConnectionState.OFFLINE, ConnectionState.CONNECTING, ConnectionState.ONLINE);
    }

    @Test
    @DisplayName("[FR-RT-05] messages before hello are ignored")
    void ignoresBeforeHello() throws Exception {
        client.start();
        ServerSocket s = nextSocket();
        s.send(stateUpdate(1, BOOT_A, 50, 5));
        s.send(hello(BOOT_A, 15_000));
        awaitState(ConnectionState.ONLINE);
        assertThat(lightVersion()).isEqualTo(7);
    }

    @Test
    @DisplayName("[FR-RT-04] a seq gap triggers a resync; contiguous and unknown message types do not")
    void seqGapResyncs() throws Exception {
        ServerSocket s = connectOnline(BOOT_A, 15_000);
        assertThat(snapshotRequests.get()).isEqualTo(1);
        s.send(stateUpdate(2, BOOT_A, 8, 80));
        s.send("{\"type\":\"future:event\",\"id\":\"msg_x\",\"ts\":\"2026-12-23T10:15:31.123Z\",\"seq\":3,\"bootId\":\"" + BOOT_A + "\",\"data\":{\"x\":1}}");
        s.send(stateUpdate(4, BOOT_A, 9, 90));
        Await.until("v9 applied", () -> lightVersion() == 9);
        assertThat(snapshotRequests.get()).as("no resync for contiguous seq / unknown type").isEqualTo(1);

        s.send(stateUpdate(7, BOOT_A, 10, 100)); // 5 and 6 missing
        Await.until("resync after gap", () -> snapshotRequests.get() == 2);
        Await.until("still online", () -> client.state() == ConnectionState.ONLINE);
        assertThat(lightVersion()).as("snapshot v7 does not override v10").isEqualTo(10);
    }

    @Test
    @DisplayName("[FR-RT-05] a new bootId after reconnect clears the store before the snapshot")
    void bootIdChangeClears() throws Exception {
        ServerSocket s = connectOnline(BOOT_A, 15_000);
        s.send(stateUpdate(2, BOOT_A, 100, 1));
        Await.until("v100", () -> lightVersion() == 100);

        s.ws.close(1001, "restart");
        awaitState(ConnectionState.RECONNECTING);
        scheduler.advance(500);
        ServerSocket s2 = nextSocket();
        s2.send(hello(BOOT_B, 15_000));
        awaitState(ConnectionState.ONLINE);
        assertThat(lightVersion()).as("cache cleared, snapshot v7 taken").isEqualTo(7);
        assertThat(client.bootId()).isEqualTo(BOOT_B);
    }

    @Test
    @DisplayName("[FR-RT-05] the same bootId after reconnect keeps the cache (version rule applies)")
    void sameBootIdKeeps() throws Exception {
        ServerSocket s = connectOnline(BOOT_A, 15_000);
        s.send(stateUpdate(2, BOOT_A, 100, 1));
        Await.until("v100", () -> lightVersion() == 100);
        s.ws.close(1001, "bye");
        awaitState(ConnectionState.RECONNECTING);
        scheduler.advance(500);
        ServerSocket s2 = nextSocket();
        s2.send(hello(BOOT_A, 15_000));
        Await.until("second snapshot", () -> snapshotRequests.get() == 2);
        awaitState(ConnectionState.ONLINE);
        assertThat(lightVersion()).isEqualTo(100);
    }

    @Test
    @DisplayName("[FR-RT-03][AC-13] no message for 2x heartbeatMs means a dead connection: reconnect")
    void heartbeatTimeout() throws Exception {
        ServerSocket s = connectOnline(BOOT_A, 1_000);
        scheduler.advance(1_000);
        Await.until("client:ping sent", () -> s.receivedTypes.contains("client:ping"));
        assertThat(client.state()).isEqualTo(ConnectionState.ONLINE);
        scheduler.advance(999);
        assertThat(client.state()).isEqualTo(ConnectionState.ONLINE);
        scheduler.advance(1);
        assertThat(client.state()).isEqualTo(ConnectionState.RECONNECTING);
        assertThat(scheduler.pendingDelays()).containsExactly(500L);
        scheduler.advance(500);
        ServerSocket s2 = nextSocket();
        assertThat(upgrades).hasSize(2);
        s2.send(hello(BOOT_A, 1_000));
        awaitState(ConnectionState.ONLINE);
    }

    @Test
    @DisplayName("[FR-RT-03] traffic keeps the watchdog from firing")
    void trafficResetsWatchdog() throws Exception {
        ServerSocket s = connectOnline(BOOT_A, 1_000);
        scheduler.advance(1_500);
        s.send(message("PongMessage.basic", 2, BOOT_A));
        Await.until("pong re-armed the watchdog", () -> scheduler.pendingDueTimes().contains(3_500L));
        scheduler.advance(1_500); // 3 s since hello, 1.5 s since the pong
        assertThat(client.state()).isEqualTo(ConnectionState.ONLINE);
    }

    @Test
    @DisplayName("[FR-RT-03][AC-13] reconnect backoff doubles on failures, resets after success; networkAvailable retries at once")
    void backoffAndNetworkAvailable() throws Exception {
        ServerSocket s = connectOnline(BOOT_A, 15_000);
        wsMode = WsMode.FAIL_503;
        s.ws.close(1001, "bye");
        awaitState(ConnectionState.RECONNECTING);
        assertThat(scheduler.pendingDelays()).containsExactly(500L);
        scheduler.advance(499);
        assertThat(upgrades).hasSize(1);
        scheduler.advance(1);
        Await.until("second attempt failed", () -> upgrades.size() == 2 && scheduler.pendingDelays().contains(1000L));
        scheduler.advance(1000);
        Await.until("third attempt failed", () -> upgrades.size() == 3 && scheduler.pendingDelays().contains(2000L));

        wsMode = WsMode.UPGRADE;
        client.networkAvailable(); // no scheduler advance needed
        ServerSocket s2 = nextSocket();
        s2.send(hello(BOOT_A, 15_000));
        awaitState(ConnectionState.ONLINE);
        assertThat(upgrades).hasSize(4);

        s2.ws.close(1001, "again");
        Await.until("reconnect scheduled", () -> scheduler.pendingDelays().contains(500L));
        assertThat(scheduler.pendingDelays()).as("policy reset after success").containsExactly(500L);
    }

    @Test
    @DisplayName("[NFR-REL-02] networkLost is only a hint: a live connection is probed, not dropped")
    void networkLostProbesLiveConnection() throws Exception {
        ServerSocket s = connectOnline(BOOT_A, 15_000);
        client.networkLost();
        assertThat(client.state()).isEqualTo(ConnectionState.ONLINE);
        Await.until("probe ping sent", () -> s.receivedTypes.contains("client:ping"));
        s.send(message("PongMessage.basic", 2, BOOT_A));
        Await.until("pong re-armed the normal watchdog", () -> scheduler.pendingDueTimes().contains(30_000L));
        scheduler.advance(RealtimeClient.PROBE_TIMEOUT_MS + 1_000);
        assertThat(client.state()).isEqualTo(ConnectionState.ONLINE);
        assertThat(upgrades).hasSize(1);
    }

    @Test
    @DisplayName("[NFR-REL-02] networkLost on a dead connection: the probe times out and backoff reconnects")
    void networkLostDeadConnectionReconnects() throws Exception {
        connectOnline(BOOT_A, 15_000);
        client.networkLost();
        scheduler.advance(RealtimeClient.PROBE_TIMEOUT_MS - 1);
        assertThat(client.state()).isEqualTo(ConnectionState.ONLINE);
        scheduler.advance(1);
        assertThat(client.state()).isEqualTo(ConnectionState.RECONNECTING);
        assertThat(scheduler.pendingDelays()).containsExactly(500L);
        scheduler.advance(500);
        nextSocket().send(hello(BOOT_A, 15_000));
        awaitState(ConnectionState.ONLINE);
    }

    @Test
    @DisplayName("[NFR-REL-02] hotspot host, no default network ever returns: backoff keeps retrying, capped at 30 s")
    void hotspotKeepsRetryingWithoutNetworkCallback() throws Exception {
        ServerSocket s = connectOnline(BOOT_A, 15_000);
        client.networkLost(); // mobile data off: no networkAvailable() will follow
        wsMode = WsMode.FAIL_503;
        s.ws.close(1001, "gone");
        awaitState(ConnectionState.RECONNECTING);
        List<Long> delays = new ArrayList<>();
        for (int attempt = 1; attempt <= 9; attempt++) {
            int failuresBefore = attempt - 1; // the first drop was a close, not a failure
            Await.until("retry scheduled", () -> handledFailures.get() == failuresBefore && scheduler.pendingCount() == 1);
            long delay = scheduler.pendingDelays().get(0);
            delays.add(delay);
            scheduler.advance(delay);
            Await.until("attempt " + attempt + " failed and was handled", () -> handledFailures.get() == failuresBefore + 1);
        }
        assertThat(delays).containsExactly(500L, 1_000L, 2_000L, 4_000L, 8_000L, 16_000L, 30_000L, 30_000L, 30_000L);
        assertThat(client.state()).isNotEqualTo(ConnectionState.OFFLINE);

        wsMode = WsMode.UPGRADE; // the Mac is reachable over the tether again
        assertThat(upgrades).hasSize(10);
        Await.until("next retry scheduled", () -> scheduler.pendingCount() == 1);
        assertThat(scheduler.pendingDelays()).containsExactly(30_000L);
        scheduler.advance(30_000);
        nextSocket().send(hello(BOOT_A, 15_000));
        awaitState(ConnectionState.ONLINE);
    }

    @Test
    @DisplayName("[NFR-REL-02] in the background no retry runs; back in the foreground it reconnects at once")
    void backgroundStopsRetriesForegroundReconnects() throws Exception {
        ServerSocket s = connectOnline(BOOT_A, 15_000);
        client.setForeground(false);
        assertThat(client.state()).as("an open socket survives the grace period").isEqualTo(ConnectionState.ONLINE);
        s.ws.close(1001, "bye");
        awaitState(ConnectionState.OFFLINE);
        assertThat(scheduler.pendingCount()).isZero();
        scheduler.advance(300_000);
        client.networkAvailable();
        assertThat(upgrades).as("no retry while in the background").hasSize(1);

        client.setForeground(true); // no scheduler advance: immediate
        nextSocket().send(hello(BOOT_A, 15_000));
        awaitState(ConnectionState.ONLINE);
        assertThat(upgrades).hasSize(2);
    }

    @Test
    @DisplayName("[NFR-REL-02] going to the background cancels a scheduled retry")
    void backgroundCancelsScheduledRetry() throws Exception {
        ServerSocket s = connectOnline(BOOT_A, 15_000);
        wsMode = WsMode.FAIL_503;
        s.ws.close(1001, "bye");
        awaitState(ConnectionState.RECONNECTING);
        assertThat(scheduler.pendingDelays()).containsExactly(500L);
        client.setForeground(false);
        assertThat(client.state()).isEqualTo(ConnectionState.OFFLINE);
        assertThat(scheduler.pendingCount()).isZero();
        scheduler.advance(120_000);
        assertThat(upgrades).hasSize(1);
        wsMode = WsMode.UPGRADE;
        client.setForeground(true);
        nextSocket().send(hello(BOOT_A, 15_000));
        awaitState(ConnectionState.ONLINE);
    }

    @Test
    @DisplayName("[NFR-SEC-01] 401 on upgrade means UNAUTHENTICATED with no retry loop")
    void upgrade401() {
        wsMode = WsMode.REJECT_401;
        client.start();
        awaitState(ConnectionState.UNAUTHENTICATED);
        assertThat(scheduler.pendingCount()).isZero();
        scheduler.advance(120_000);
        assertThat(upgrades).hasSize(1);
        client.networkAvailable();
        assertThat(upgrades).hasSize(1);
    }

    @Test
    @DisplayName("[NFR-SEC-01] close code 4001 means UNAUTHENTICATED with no retry loop")
    void close4001() throws Exception {
        ServerSocket s = connectOnline(BOOT_A, 15_000);
        s.ws.close(4001, "session revoked");
        awaitState(ConnectionState.UNAUTHENTICATED);
        assertThat(scheduler.pendingCount()).isZero();
        scheduler.advance(120_000);
        assertThat(upgrades).hasSize(1);
    }

    @Test
    @DisplayName("[NFR-SEC-01] a 401 on the snapshot request means UNAUTHENTICATED")
    void snapshot401() throws Exception {
        devicesStatus = 401;
        client.start();
        nextSocket().send(hello(BOOT_A, 15_000));
        awaitState(ConnectionState.UNAUTHENTICATED);
        assertThat(scheduler.pendingCount()).isZero();
    }

    @Test
    @DisplayName("[FR-CMD-04] command:result is delivered to listeners")
    void commandResult() throws Exception {
        ServerSocket s = connectOnline(BOOT_A, 15_000);
        s.send(message("CommandResultMessage.ok", 2, BOOT_A));
        Await.until("command result", () -> commandResults.size() == 1);
        assertThat(commandResults.get(0).status).isEqualTo("succeeded");
    }

    @Test
    @DisplayName("[FR-UI-06] realtime events reach the store (created, status, deleted)")
    void eventsReachStore() throws Exception {
        ServerSocket s = connectOnline(BOOT_A, 15_000);
        JsonObject created = JsonParser.parseString(message("DeviceCreatedMessage.light", 2, BOOT_A)).getAsJsonObject();
        created.getAsJsonObject("data").getAsJsonObject("device").addProperty("id", "dev_01JF8Z3W5Q9V2K7M4N6P8R0009");
        s.send(created.toString());
        s.send(message("DeviceStatusMessage.offline", 3, BOOT_A));
        s.send(message("DeviceDeletedMessage.basic", 4, BOOT_A));
        Await.until("created device present", () -> store.snapshot().device("dev_01JF8Z3W5Q9V2K7M4N6P8R0009") != null);
        String deleted = JsonParser.parseString(Fixtures.json("DeviceDeletedMessage.basic")).getAsJsonObject()
                .getAsJsonObject("data").get("deviceId").getAsString();
        Await.until("deleted device gone", () -> store.snapshot().device(deleted) == null);
        assertThat(snapshotRequests.get()).isEqualTo(1);
    }

    @Test
    @DisplayName("[FR-UI-07] stop() goes OFFLINE and cancels every timer")
    void stop() throws Exception {
        connectOnline(BOOT_A, 15_000);
        client.stop();
        assertThat(client.state()).isEqualTo(ConnectionState.OFFLINE);
        assertThat(scheduler.pendingCount()).isZero();
        client.networkAvailable();
        assertThat(upgrades).hasSize(1);
    }

    // ------------------------------------------------------------------ AND-004 sync status

    @Test
    @DisplayName("[FR-UI-07] sync status: each scheduled retry reports its attempt number and delay; a sync resets it")
    void retryScheduledReportsAttemptAndDelay() throws Exception {
        ServerSocket s = connectOnline(BOOT_A, 15_000);
        assertThat(syncEvents).containsExactly("synced");
        wsMode = WsMode.FAIL_503;
        s.ws.close(1001, "bye");
        awaitState(ConnectionState.RECONNECTING);
        Await.until("first retry reported", () -> syncEvents.contains("retry 1 500"));
        scheduler.advance(500);
        Await.until("second retry reported", () -> syncEvents.contains("retry 2 1000"));
        wsMode = WsMode.UPGRADE;
        scheduler.advance(1000);
        nextSocket().send(hello(BOOT_A, 15_000));
        awaitState(ConnectionState.ONLINE);
        Await.until("synced again", () -> syncEvents.get(syncEvents.size() - 1).equals("synced"));
        assertThat(syncEvents).as("same bootId, no gap: no resync notice").noneMatch(e -> e.startsWith("resynced"));
    }

    @Test
    @DisplayName("[FR-RT-05] sync status: a new bootId is reported as HUB_RESTARTED after its snapshot")
    void resyncReasonHubRestarted() throws Exception {
        ServerSocket s = connectOnline(BOOT_A, 15_000);
        s.ws.close(1001, "restart");
        awaitState(ConnectionState.RECONNECTING);
        scheduler.advance(500);
        nextSocket().send(hello(BOOT_B, 15_000));
        awaitState(ConnectionState.ONLINE);
        Await.until("notice", () -> syncEvents.contains("resynced HUB_RESTARTED"));
        assertThat(syncEvents.subList(syncEvents.size() - 2, syncEvents.size()))
                .containsExactly("synced", "resynced HUB_RESTARTED");
        assertThat(syncEvents.stream().filter(e -> e.startsWith("resynced")).count()).isEqualTo(1);
    }

    @Test
    @DisplayName("[FR-RT-04] sync status: a seq gap is reported as MISSED_UPDATES once its resync lands")
    void resyncReasonMissedUpdates() throws Exception {
        ServerSocket s = connectOnline(BOOT_A, 15_000);
        s.send(stateUpdate(2, BOOT_A, 8, 80));
        Await.until("v8", () -> lightVersion() == 8);
        assertThat(syncEvents).noneMatch(e -> e.startsWith("resynced"));
        s.send(stateUpdate(5, BOOT_A, 9, 90)); // 3 and 4 missing
        Await.until("notice", () -> syncEvents.contains("resynced MISSED_UPDATES"));
        assertThat(snapshotRequests.get()).isEqualTo(2);
    }

    @Test
    @DisplayName("[NFR-SEC-01] close 4001 reports the hub's reason before UNAUTHENTICATED")
    void close4001ReportsReason() throws Exception {
        List<String> order = new CopyOnWriteArrayList<>();
        client.addListener(new RealtimeClient.Listener() {
            @Override
            public void onConnectionStateChanged(ConnectionState state) {
                order.add(state.name());
            }

            @Override
            public void onSignedOut(String reason) {
                order.add("signedOut " + reason);
            }
        });
        ServerSocket s = connectOnline(BOOT_A, 15_000);
        s.ws.close(4001, "session revoked");
        awaitState(ConnectionState.UNAUTHENTICATED);
        assertThat(order.subList(order.size() - 2, order.size())).containsExactly("signedOut session revoked", "UNAUTHENTICATED");
        assertThat(syncEvents).containsOnlyOnce("signedOut session revoked");
    }

    @Test
    @DisplayName("[FR-RT-04] Resync now: replaces the socket and runs hello, subscribe, snapshot again")
    void resyncNowReconnectsSubscribesAndSnapshots() throws Exception {
        connectOnline(BOOT_A, 15_000);
        log.clear();
        client.resyncNow();
        assertThat(client.state()).isEqualTo(ConnectionState.RECONNECTING);
        ServerSocket s2 = nextSocket();
        assertThat(upgrades).hasSize(2);
        assertThat(log).as("nothing before the new hello").isEmpty();
        s2.send(hello(BOOT_A, 15_000));
        awaitState(ConnectionState.ONLINE);
        assertThat(log).containsExactly("send:client:subscribe", "snapshot:devices", "snapshot:groups");
        assertThat(snapshotRequests.get()).isEqualTo(2);
    }

    @Test
    @DisplayName("[NFR-SEC-01] Resync now does nothing after 4001, and starts a stopped client")
    void resyncNowAfterSignOutAndWhenStopped() throws Exception {
        ServerSocket s = connectOnline(BOOT_A, 15_000);
        s.ws.close(4001, "session revoked");
        awaitState(ConnectionState.UNAUTHENTICATED);
        client.resyncNow();
        assertThat(client.state()).isEqualTo(ConnectionState.UNAUTHENTICATED);
        assertThat(upgrades).hasSize(1);

        client.stop();
        client.resyncNow();
        ServerSocket s2 = nextSocket();
        s2.send(hello(BOOT_A, 15_000));
        awaitState(ConnectionState.ONLINE);
    }

    @Test
    @DisplayName("[FR-RT-05][NFR-SEC-01] access.changed reports the access, resnapshots and drops hidden devices; a later grant brings them back")
    void accessChanged() throws Exception {
        List<com.nexus.core.dto.Access> seen = new CopyOnWriteArrayList<>();
        client.addListener(new RealtimeClient.Listener() {
            @Override
            public void onConnectionStateChanged(ConnectionState state) {}

            @Override
            public void onAccessChanged(com.nexus.core.dto.Access access) {
                seen.add(access);
            }
        });
        ServerSocket socket = connectOnline(BOOT_A, 15_000);
        assertThat(store.snapshot().device(LIGHT)).isNotNull();
        String full = devicesBody;

        devicesBody = "{\"items\":[]}";
        socket.send(message("AccessChangedMessage.member", 2, BOOT_A));
        Await.until("hidden device leaves the store", () -> store.snapshot().device(LIGHT) == null);
        assertThat(seen).hasSize(1);
        assertThat(seen.get(0).admin).isFalse();
        assertThat(snapshotRequests.get()).isEqualTo(2);

        devicesBody = full;
        socket.send(message("AccessChangedMessage.member", 3, BOOT_A));
        Await.until("granted again", () -> store.snapshot().device(LIGHT) != null);
        assertThat(client.state()).isEqualTo(ConnectionState.ONLINE);
    }
}
