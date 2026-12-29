package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.CommandRequest;
import com.nexus.core.testing.Fixtures;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import mockwebserver3.MockResponse;
import mockwebserver3.MockWebServer;
import mockwebserver3.RecordedRequest;
import mockwebserver3.SocketEffect;
import okhttp3.OkHttpClient;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** CCR-REV-001 on the client: one key per user action, reused only by automatic retries. */
class CommandIdempotencyTest {
    private static final String DEVICE = "dev_01JF8Z3W5Q9V2K7M4N6P8R0001";

    private MockWebServer server;
    private ApiClient api;

    @BeforeEach
    void setUp() throws Exception {
        server = new MockWebServer();
        server.start();
        String token = "test-" + UUID.randomUUID();
        OkHttpClient fast = new OkHttpClient.Builder()
                .connectTimeout(Duration.ofSeconds(2)).readTimeout(Duration.ofMillis(500)).retryOnConnectionFailure(false).build();
        api = new ApiClient(ServerConfig.of(server.getHostName(), server.getPort()), () -> token, fast);
    }

    @AfterEach
    void tearDown() {
        server.close();
    }

    private static MockResponse json(int code, String body) {
        return new MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body).build();
    }

    private static MockResponse dropped() {
        return new MockResponse.Builder().onResponseStart(SocketEffect.ShutdownConnection.INSTANCE).build();
    }

    private String keyOf(RecordedRequest r) {
        JsonObject body = JsonParser.parseString(r.getBody().utf8()).getAsJsonObject();
        return body.has("idempotencyKey") ? body.get("idempotencyKey").getAsString() : null;
    }

    private List<String> drainKeys(int n) throws InterruptedException {
        List<String> keys = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            RecordedRequest r = server.takeRequest(5, TimeUnit.SECONDS);
            assertThat(r).isNotNull();
            keys.add(keyOf(r));
        }
        return keys;
    }

    @Test
    @DisplayName("[FR-CMD-01] each user action gets a fresh key matching the contract pattern")
    void freshKeyPerAction() throws Exception {
        server.enqueue(json(200, Fixtures.json("CommandRecord.succeeded")));
        server.enqueue(json(200, Fixtures.json("CommandRecord.succeeded")));
        CommandRequest req = CommandRequest.set("power", true);
        api.submitCommand(DEVICE, req);
        api.submitCommand(DEVICE, req); // the same request object, a second user action
        List<String> keys = drainKeys(2);
        assertThat(keys).allSatisfy(k -> assertThat(k).matches("^[A-Za-z0-9_-]{8,64}$"));
        assertThat(keys.get(0)).isNotEqualTo(keys.get(1));
        assertThat(req.idempotencyKey).as("the caller's request is not mutated").isNull();
    }

    @Test
    @DisplayName("[FR-CMD-01] a dropped connection is retried automatically with the SAME key")
    void retryReusesKey() throws Exception {
        server.enqueue(dropped());
        server.enqueue(dropped());
        server.enqueue(json(200, Fixtures.json("CommandRecord.succeeded")));
        CommandRecord r = api.submitCommand(DEVICE, CommandRequest.toggle("power"));
        assertThat(r.status).isEqualTo("succeeded");
        List<String> keys = drainKeys(3);
        assertThat(keys).containsOnly(keys.get(0));
        assertThat(keys.get(0)).isNotNull();
    }

    @Test
    @DisplayName("[FR-CMD-07] retries stop after COMMAND_ATTEMPTS and surface as a connectivity failure")
    void retriesAreBounded() throws Exception {
        for (int i = 0; i < ApiClient.COMMAND_ATTEMPTS + 1; i++) server.enqueue(dropped());
        ConnectivityException e = catchThrowableOfType(ConnectivityException.class,
                () -> api.submitCommand(DEVICE, CommandRequest.set("power", true)));
        assertThat(e).isNotNull();
        assertThat(server.getRequestCount()).isEqualTo(ApiClient.COMMAND_ATTEMPTS);
    }

    @Test
    @DisplayName("[FR-CMD-07] 409 CONFLICT (key reused with another payload) is shown, never retried")
    void conflictIsNotRetried() throws Exception {
        server.enqueue(json(409, "{\"error\":{\"code\":\"CONFLICT\",\"message\":\"Idempotency key already used for a different command\","
                + "\"details\":{\"commandId\":\"cmd_01JF8Z3W5Q9V2K7M4N6P8R0001\"}}}"));
        NexusApiException e = catchThrowableOfType(NexusApiException.class,
                () -> api.submitCommand(DEVICE, CommandRequest.set("power", true)));
        assertThat(e.isConflict()).isTrue();
        assertThat(e.details()).containsEntry("commandId", "cmd_01JF8Z3W5Q9V2K7M4N6P8R0001");
        assertThat(server.getRequestCount()).isEqualTo(1);
    }

    @Test
    @DisplayName("[FR-CMD-07] an HTTP error (the hub answered) is final: no automatic retry")
    void httpErrorsAreNotRetried() throws Exception {
        server.enqueue(json(503, "{\"error\":{\"code\":\"INTERNAL\",\"message\":\"busy\"}}"));
        catchThrowableOfType(NexusApiException.class, () -> api.submitCommand(DEVICE, CommandRequest.set("power", true)));
        assertThat(server.getRequestCount()).isEqualTo(1);
    }

    @Test
    @DisplayName("[FR-CMD-01] a caller-supplied valid key is kept as is")
    void callerKeyKept() throws Exception {
        server.enqueue(json(200, Fixtures.json("CommandRecord.succeeded")));
        api.submitCommand(DEVICE, CommandRequest.set("power", true).withIdempotencyKey("my_key-12345"));
        assertThat(drainKeys(1)).containsExactly("my_key-12345");
    }
}
