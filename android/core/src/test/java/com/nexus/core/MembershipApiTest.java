package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.google.gson.JsonParser;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.GroupMembershipChange;
import com.nexus.core.testing.Fixtures;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import mockwebserver3.MockResponse;
import mockwebserver3.MockWebServer;
import mockwebserver3.RecordedRequest;
import okhttp3.OkHttpClient;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** AND-006: contract 1.4.0 (ADR-0012) add/remove member against MockWebServer, and the store applying the answer. */
class MembershipApiTest {
    private static final String GROUP = "grp_01JF8Z3W5Q9V2K7M4N6P8R0001";
    private static final String OLD = "grp_01JF8Z3W5Q9V2K7M4N6P8R0002";
    private static final String FIRST = "dev_01JF8Z3W5Q9V2K7M4N6P8R0001";
    private static final String SECOND = "dev_01JF8Z3W5Q9V2K7M4N6P8R0003";

    private MockWebServer server;
    private ApiClient api;

    @BeforeEach
    void setUp() throws Exception {
        server = new MockWebServer();
        server.start();
        String token = "test-" + UUID.randomUUID();
        OkHttpClient fast = new OkHttpClient.Builder()
                .connectTimeout(Duration.ofSeconds(2)).readTimeout(Duration.ofSeconds(2)).retryOnConnectionFailure(false).build();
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
    @DisplayName("[FR-DEV-07] addGroupMembers posts the ids and parses the moves")
    void add() throws Exception {
        server.enqueue(json(200, Fixtures.json("GroupMembershipChange.added")));
        GroupMembershipChange r = api.addGroupMembers(GROUP, List.of(FIRST, SECOND));
        RecordedRequest req = take();
        assertThat(req.getMethod() + " " + req.getTarget()).isEqualTo("POST /api/v1/groups/" + GROUP + "/members");
        assertThat(req.getHeaders().get("Authorization")).startsWith("Bearer test-");
        assertThat(JsonParser.parseString(req.getBody().utf8()))
                .isEqualTo(JsonParser.parseString("{\"deviceIds\":[\"" + FIRST + "\",\"" + SECOND + "\"]}"));
        assertThat(r.group.deviceIds).containsExactly(FIRST, SECOND);
        assertThat(r.moved).extracting(m -> m.deviceId).containsExactly(FIRST, SECOND);
        assertThat(r.moved.get(0).fromGroupId).isEqualTo(OLD);
        assertThat(r.moved.get(0).toGroupId).isEqualTo(GROUP);
        assertThat(r.moved.get(1).fromGroupId).isNull();
    }

    @Test
    @DisplayName("[FR-DEV-07] removeGroupMember deletes the member and parses the move to ungrouped")
    void remove() throws Exception {
        server.enqueue(json(200, Fixtures.json("GroupMembershipChange.removed")));
        GroupMembershipChange r = api.removeGroupMember(GROUP, FIRST);
        RecordedRequest req = take();
        assertThat(req.getMethod() + " " + req.getTarget()).isEqualTo("DELETE /api/v1/groups/" + GROUP + "/members/" + FIRST);
        assertThat(r.group.deviceIds).isEmpty();
        assertThat(r.moved).singleElement().satisfies(m -> {
            assertThat(m.fromGroupId).isEqualTo(GROUP);
            assertThat(m.toGroupId).isNull();
        });
    }

    @Test
    @DisplayName("[FR-DEV-07] unknown device ids are 400 and a non-member is 404")
    void errors() throws Exception {
        server.enqueue(json(400, error("VALIDATION_FAILED", "Unknown device ids")));
        NexusApiException bad = catchThrowableOfType(NexusApiException.class, () -> api.addGroupMembers(GROUP, List.of(FIRST)));
        assertThat(bad.status()).isEqualTo(400);
        assertThat(bad.code()).isEqualTo("VALIDATION_FAILED");
        server.enqueue(json(404, error("NOT_FOUND", "Not a member")));
        NexusApiException missing = catchThrowableOfType(NexusApiException.class, () -> api.removeGroupMember(GROUP, FIRST));
        assertThat(missing.status()).isEqualTo(404);
        assertThat(missing.getMessage()).contains("Not a member");
    }

    @Test
    @DisplayName("[FR-DEV-07] the store applies the answer at once: the moved device leaves its old group")
    void storeApplies() {
        DeviceStore store = new DeviceStore();
        Device d = new Device();
        d.id = FIRST;
        d.name = "Lamp";
        d.rev = 1;
        d.groupIds = List.of(OLD);
        store.applyDevice(d);
        Group old = new Group();
        old.id = OLD;
        old.name = "Kitchen";
        old.deviceIds = List.of(FIRST);
        store.replaceGroups(List.of(old));

        store.applyMembershipChange(Json.fromJson(Fixtures.json("GroupMembershipChange.added"), GroupMembershipChange.class));
        assertThat(store.snapshot().groups.get(OLD).deviceIds).isEmpty();
        assertThat(store.snapshot().device(FIRST).groupIds).containsExactly(GROUP);

        store.applyMembershipChange(Json.fromJson(Fixtures.json("GroupMembershipChange.removed"), GroupMembershipChange.class));
        assertThat(store.snapshot().groups.get(GROUP).deviceIds).isEmpty();
        assertThat(store.snapshot().device(FIRST).groupIds).isEmpty();
    }
}
