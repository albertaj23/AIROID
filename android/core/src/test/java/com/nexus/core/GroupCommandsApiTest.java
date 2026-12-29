package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.nexus.core.dto.EventPage;
import com.nexus.core.dto.GroupCommandItem;
import com.nexus.core.dto.GroupCommandResponse;
import com.nexus.core.testing.Fixtures;
import java.time.Duration;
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

/** AND-005: contract 1.3.0 (ADR-0011) group commands and the events groupId filter against MockWebServer. */
class GroupCommandsApiTest {
    private static final String GROUP = "grp_01JF8Z3W5Q9V2K7M4N6P8R0001";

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

    private static String error(String code, String message) {
        return "{\"error\":{\"code\":\"" + code + "\",\"message\":\"" + message + "\"}}";
    }

    private RecordedRequest take() throws InterruptedException {
        RecordedRequest r = server.takeRequest(5, TimeUnit.SECONDS);
        assertThat(r).isNotNull();
        return r;
    }

    @Test
    @DisplayName("[FR-DEV-07] executeGroupCommand posts to /groups/:id/commands and parses the 202 fixture")
    void postsAndParses() throws Exception {
        server.enqueue(json(202, Fixtures.json("GroupCommandResponse.mixed")));
        GroupCommandResponse r = api.executeGroupCommand(GROUP, "power", false, "retry_key_0002");
        RecordedRequest req = take();
        assertThat(req.getMethod() + " " + req.getTarget()).isEqualTo("POST /api/v1/groups/" + GROUP + "/commands");
        assertThat(JsonParser.parseString(req.getBody().utf8()))
                .isEqualTo(JsonParser.parseString(Fixtures.json("GroupCommandRequest.all_off")));
        assertThat(r.groupId).isEqualTo(GROUP);
        assertThat(r.items).hasSize(2);
        assertThat(r.items.get(0).isSubmitted()).isTrue();
        assertThat(r.items.get(0).command.status).isEqualTo("pending");
        assertThat(r.items.get(1).outcome).isEqualTo(GroupCommandItem.SKIPPED);
        assertThat(r.items.get(1).reason).isEqualTo("no_capability");
    }

    @Test
    @DisplayName("[FR-CMD-01] a missing key becomes one fresh contract-valid key; the body never carries a command type")
    void freshKey() throws Exception {
        server.enqueue(json(202, Fixtures.json("GroupCommandResponse.mixed")));
        server.enqueue(json(202, Fixtures.json("GroupCommandResponse.mixed")));
        api.executeGroupCommand(GROUP, "brightness", 60L, null);
        api.executeGroupCommand(GROUP, "brightness", 60L, null);
        JsonObject a = JsonParser.parseString(take().getBody().utf8()).getAsJsonObject();
        JsonObject b = JsonParser.parseString(take().getBody().utf8()).getAsJsonObject();
        assertThat(a.get("idempotencyKey").getAsString()).matches(IdempotencyKeys.PATTERN.pattern());
        assertThat(a.get("idempotencyKey")).isNotEqualTo(b.get("idempotencyKey"));
        assertThat(a.keySet()).containsExactlyInAnyOrder("capability", "value", "idempotencyKey"); // invalid/GroupCommandRequest.toggle has "type"
        assertThat(a.get("value").getAsInt()).isEqualTo(60);
    }

    @Test
    @DisplayName("[FR-CMD-01] only a missing response is retried automatically, with the same key; an invalid key is refused locally")
    void retriesReuseKey() throws Exception {
        server.enqueue(new MockResponse.Builder().onResponseStart(SocketEffect.ShutdownConnection.INSTANCE).build());
        server.enqueue(json(202, Fixtures.json("GroupCommandResponse.mixed")));
        api.executeGroupCommand(GROUP, "power", true, null);
        String first = JsonParser.parseString(take().getBody().utf8()).getAsJsonObject().get("idempotencyKey").getAsString();
        String second = JsonParser.parseString(take().getBody().utf8()).getAsJsonObject().get("idempotencyKey").getAsString();
        assertThat(second).isEqualTo(first);
        catchThrowableOfType(IllegalArgumentException.class, () -> api.executeGroupCommand(GROUP, "power", true, "short"));
        assertThat(server.getRequestCount()).isEqualTo(2);
    }

    @Test
    @DisplayName("[FR-DEV-07] 404, 422 and 409 map to NexusApiException and are not retried")
    void errors() throws Exception {
        server.enqueue(json(404, error("NOT_FOUND", "Group not found")));
        server.enqueue(json(422, error("CAPABILITY_NOT_FOUND", "No member has capability volume")));
        server.enqueue(json(409, "{\"error\":{\"code\":\"CONFLICT\",\"message\":\"Idempotency key already used\",\"details\":{\"commandId\":\"cmd_01JF8Z3W5Q9V2K7M4N6P8R0001\"}}}"));
        NexusApiException notFound = catchThrowableOfType(NexusApiException.class, () -> api.executeGroupCommand(GROUP, "power", true, null));
        NexusApiException invalid = catchThrowableOfType(NexusApiException.class, () -> api.executeGroupCommand(GROUP, "volume", 3L, null));
        NexusApiException conflict = catchThrowableOfType(NexusApiException.class, () -> api.executeGroupCommand(GROUP, "power", false, "reused_key_0001"));
        assertThat(notFound.status()).isEqualTo(404);
        assertThat(notFound.getMessage()).isEqualTo("Group not found");
        assertThat(invalid.status()).isEqualTo(422);
        assertThat(invalid.code()).isEqualTo("CAPABILITY_NOT_FOUND");
        assertThat(conflict.isConflict()).isTrue();
        assertThat(conflict.details()).containsKey("commandId");
        assertThat(server.getRequestCount()).isEqualTo(3);
    }

    @Test
    @DisplayName("[FR-LOG-04] listEvents sends groupId only when given and parses device.moved")
    void eventsGroupFilter() throws Exception {
        String page = "{\"items\":[" + Fixtures.json("EventRecord.moved") + "]}";
        server.enqueue(json(200, page));
        server.enqueue(json(200, page));
        EventPage filtered = api.listEvents(50, null, null, null, GROUP);
        api.listEvents(50, null, null, null);
        assertThat(take().getTarget()).isEqualTo("/api/v1/events?limit=50&groupId=" + GROUP);
        assertThat(take().getTarget()).isEqualTo("/api/v1/events?limit=50");
        assertThat(filtered.items.get(0).type).isEqualTo("device.moved");
        assertThat(filtered.items.get(0).payload).containsKeys("fromGroupId", "toGroupId");
    }
}
