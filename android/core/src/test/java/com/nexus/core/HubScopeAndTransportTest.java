package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.nexus.core.dto.Device;
import com.nexus.core.testing.Await;
import com.nexus.core.testing.FakeScheduler;
import com.nexus.core.testing.Fixtures;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import mockwebserver3.Dispatcher;
import mockwebserver3.MockResponse;
import mockwebserver3.MockWebServer;
import mockwebserver3.RecordedRequest;
import okhttp3.OkHttpClient;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** Tokens scoped per hub, and the realtime transport built by {@link RealtimeClient#forHub}. */
class HubScopeAndTransportTest {
    private static final String BOOT = "boot_01JF8Z3W5Q9V2K7M4N6P8R0001";
    private static final String LIGHT = "dev_01JF8Z3W5Q9V2K7M4N6P8R0001";

    /** A hub on MockWebServer that records requests and upgrades WebSockets. */
    private static final class Hub {
        final MockWebServer server = new MockWebServer();
        final List<RecordedRequest> requests = new CopyOnWriteArrayList<>();
        final LinkedBlockingQueue<WebSocket> sockets = new LinkedBlockingQueue<>();

        Hub() throws Exception {
            server.setDispatcher(new Dispatcher() {
                @Override
                public MockResponse dispatch(RecordedRequest r) {
                    requests.add(r);
                    if (r.getTarget().equals("/api/v1/ws")) {
                        return new MockResponse.Builder().webSocketUpgrade(new WebSocketListener() {
                            @Override
                            public void onOpen(WebSocket ws, okhttp3.Response response) {
                                sockets.add(ws);
                            }

                            @Override
                            public void onClosing(WebSocket ws, int code, String reason) {
                                ws.close(1000, null);
                            }
                        }).build();
                    }
                    if (r.getTarget().startsWith("/api/v1/devices")) return json(Fixtures.json("DeviceListResponse.with_state"));
                    if (r.getTarget().equals("/api/v1/groups")) return json(Fixtures.json("GroupListResponse.basic"));
                    return json("{\"status\":\"ok\",\"version\":\"0.1.0\",\"uptimeSeconds\":1}");
                }
            });
            server.start();
        }

        ServerConfig config() {
            return ServerConfig.of(server.getHostName(), server.getPort());
        }

        String lastAuth() {
            return requests.get(requests.size() - 1).getHeaders().get("Authorization");
        }
    }

    private static MockResponse json(String body) {
        return new MockResponse.Builder().code(200).addHeader("Content-Type", "application/json").body(body).build();
    }

    private Hub a;
    private Hub b;
    private final Map<String, String> tokensByHub = new ConcurrentHashMap<>();
    private final List<String> asked = new CopyOnWriteArrayList<>();
    private final TokenSource tokens = hub -> {
        asked.add(hub.hubKey());
        return tokensByHub.get(hub.hubKey());
    };
    private final ScheduledExecutorService serverSide = Executors.newSingleThreadScheduledExecutor();
    private RealtimeClient realtime;

    @BeforeEach
    void setUp() throws Exception {
        a = new Hub();
        b = new Hub();
    }

    @AfterEach
    void tearDown() {
        if (realtime != null) realtime.stop();
        serverSide.shutdownNow();
        a.server.close();
        b.server.close();
    }

    @Test
    @DisplayName("[NFR-SEC-01] ApiClient asks only for its own hub's token: A -> B -> A never leaks")
    void restTokenScopedPerHub() throws Exception {
        String tokenA = "test-a-" + UUID.randomUUID();
        tokensByHub.put(a.config().hubKey(), tokenA);
        OkHttpClient shared = ApiClient.defaultHttpClient(); // one pool for both hubs, as in the app

        new ApiClient(a.config(), tokens, shared).listGroups();
        assertThat(a.lastAuth()).isEqualTo("Bearer " + tokenA);

        new ApiClient(b.config(), tokens, shared).listGroups();
        assertThat(b.lastAuth()).as("hub B never sees hub A's token").isNull();

        new ApiClient(a.config(), tokens, shared).listGroups();
        assertThat(a.lastAuth()).isEqualTo("Bearer " + tokenA);
        assertThat(asked).containsExactly(a.config().hubKey(), b.config().hubKey(), a.config().hubKey());
        for (RecordedRequest r : b.requests) assertThat(String.valueOf(r.getHeaders().get("Authorization"))).doesNotContain(tokenA);
    }

    @Test
    @DisplayName("[NFR-SEC-01] RealtimeClient.forHub upgrades with the token of the ApiClient's own hub")
    void realtimeTokenScopedPerHub() throws Exception {
        String tokenB = "test-b-" + UUID.randomUUID();
        tokensByHub.put(a.config().hubKey(), "test-a-" + UUID.randomUUID());
        tokensByHub.put(b.config().hubKey(), tokenB);
        ApiClient api = new ApiClient(b.config(), tokens, ApiClient.defaultHttpClient());
        realtime = RealtimeClient.forHub(api, new DeviceStore(), new ReconnectPolicy(() -> 0.5), new FakeScheduler(), Runnable::run);
        realtime.start();
        assertThat(b.sockets.poll(5, TimeUnit.SECONDS)).isNotNull();
        RecordedRequest upgrade = b.requests.get(0);
        assertThat(upgrade.getTarget()).isEqualTo("/api/v1/ws");
        assertThat(upgrade.getHeaders().get("Authorization")).isEqualTo("Bearer " + tokenB);
        assertThat(a.requests).isEmpty();
    }

    @Test
    @DisplayName("[FR-RT-03] the WebSocket client has no read timeout, so the REST 15 s timeout cannot kill it")
    void webSocketClientHasNoReadTimeout() {
        ApiClient api = new ApiClient(a.config(), tokens, ApiClient.defaultHttpClient());
        assertThat(api.httpClient().readTimeoutMillis()).isEqualTo(15_000);
        assertThat(api.webSocketClient().readTimeoutMillis()).isZero();
        assertThat(api.webSocketClient().connectionPool()).isSameAs(api.httpClient().connectionPool());
    }

    @Test
    @DisplayName("[FR-RT-03] an idle healthy socket outlives the REST read timeout and still delivers updates")
    void idleSocketSurvivesRestReadTimeout() throws Exception {
        tokensByHub.put(a.config().hubKey(), "test-a-" + UUID.randomUUID());
        OkHttpClient shortRead = new OkHttpClient.Builder().readTimeout(Duration.ofMillis(200)).build();
        ApiClient api = new ApiClient(a.config(), tokens, shortRead);
        DeviceStore store = new DeviceStore();
        realtime = RealtimeClient.forHub(api, store, new ReconnectPolicy(() -> 0.5), new FakeScheduler(), Runnable::run);
        realtime.start();
        WebSocket server = a.sockets.poll(5, TimeUnit.SECONDS);
        assertThat(server).isNotNull();
        JsonObject hello = JsonParser.parseString(Fixtures.json("ServerHello.basic")).getAsJsonObject();
        hello.addProperty("bootId", BOOT);
        server.send(hello.toString());
        Await.until("online", () -> realtime.state() == ConnectionState.ONLINE);

        // Stay silent for 5x the read timeout, then push an update; the FakeScheduler keeps the
        // heartbeat watchdog out of the picture, so only a read timeout could break the socket.
        JsonObject update = JsonParser.parseString(Fixtures.json("DeviceUpdatedMessage.brightness")).getAsJsonObject();
        update.addProperty("seq", 2);
        update.addProperty("bootId", BOOT);
        update.getAsJsonObject("data").getAsJsonObject("state").addProperty("version", 99);
        serverSide.schedule(() -> server.send(update.toString()), 1_000, TimeUnit.MILLISECONDS);
        Await.until("update after the idle period", () -> {
            Device d = store.snapshot().device(LIGHT);
            return d != null && d.state != null && d.state.version == 99;
        });
        assertThat(realtime.state()).isEqualTo(ConnectionState.ONLINE);
        assertThat(a.requests.stream().filter(r -> r.getTarget().equals("/api/v1/ws")).count()).isEqualTo(1);
    }
}
