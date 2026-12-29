package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.nexus.core.dto.Device;
import com.nexus.core.dto.Group;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import mockwebserver3.MockResponse;
import mockwebserver3.MockWebServer;
import mockwebserver3.RecordedRequest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** AND-009: sign-up, network and code calls (contract 2.2.0 and 2.3.0), and the store's network view. */
class NetworksApiTest {
    private static final String NET = "net_00000000000000000000000001";
    private static final String OTHER = "net_00000000000000000000000002";
    private static final String USER = "usr_01JF8Z3W5Q9V2K7M4N6P8R0001";
    private static final String SECRET = "not-a-real-password";
    private static final String CODE = "ABCDE-12345"; // the shape of a code, not one

    private MockWebServer server;
    private ApiClient client;

    @BeforeEach
    void setUp() throws IOException {
        server = new MockWebServer();
        server.start();
        String token = "test-" + UUID.randomUUID();
        client = new ApiClient(ServerConfig.of(server.getHostName(), server.getPort()), hub -> token,
                ApiClient.defaultHttpClient());
    }

    @AfterEach
    void tearDown() {
        server.close();
    }

    private static MockResponse json(int code, String body) {
        return new MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body).build();
    }

    private interface Op {
        void run() throws NexusException;
    }

    /** Sends one call and returns "METHOD target body". */
    private String sent(String answer, Op op) throws Exception {
        server.enqueue(json(200, answer));
        op.run();
        RecordedRequest r = server.takeRequest(5, TimeUnit.SECONDS);
        return r.getMethod() + " " + r.getTarget() + (r.getBody() == null ? "" : " " + r.getBody().utf8());
    }

    @Test
    @DisplayName("[FR-AUTH-01] the sign-up, network and code routes, with their bodies")
    void routes() throws Exception {
        assertThat(sent("{}", () -> client.signup("sam", SECRET))).startsWith("POST /api/v1/auth/signup ")
                .contains("\"username\":\"sam\"", "\"clientType\":\"android\"").doesNotContain("email");
        assertThat(sent("{\"items\":[]}", client::listNetworks)).isEqualTo("GET /api/v1/networks");
        assertThat(sent("{}", () -> client.createNetwork("Cabin", null))).startsWith("POST /api/v1/networks ")
                .doesNotContain("hubCode");
        assertThat(sent("{}", () -> client.createNetwork("Cabin", " abcde-12345 "))).contains("\"hubCode\":");
        assertThat(sent("{}", () -> client.updateNetwork(NET, null, true)))
                .isEqualTo("PATCH /api/v1/networks/" + NET + " {\"approveJoins\":true}");
        assertThat(sent("{}", () -> client.deleteNetwork(NET, "Home")))
                .isEqualTo("DELETE /api/v1/networks/" + NET + " {\"name\":\"Home\"}");
        assertThat(sent("{}", () -> client.previewJoinCode(CODE))).startsWith("POST /api/v1/networks/join/preview ");
        assertThat(sent("{}", () -> client.joinNetwork(CODE))).startsWith("POST /api/v1/networks/join ");
        assertThat(sent("{\"items\":[]}", () -> client.listNetworkMembers(NET)))
                .isEqualTo("GET /api/v1/networks/" + NET + "/members");
        assertThat(sent("{}", () -> client.updateNetworkMember(NET, USER, "admin", null)))
                .isEqualTo("PATCH /api/v1/networks/" + NET + "/members/" + USER + " {\"role\":\"admin\"}");
        assertThat(sent("{}", () -> client.removeNetworkMember(NET, USER)))
                .startsWith("DELETE /api/v1/networks/" + NET + "/members/" + USER);
        assertThat(sent("{}", () -> client.joinCode(NET))).isEqualTo("GET /api/v1/networks/" + NET + "/join-code");
        assertThat(sent("{}", () -> client.createJoinCode(NET))).startsWith("POST /api/v1/networks/" + NET + "/join-code");
        assertThat(sent("{}", () -> client.revokeJoinCode(NET))).startsWith("DELETE /api/v1/networks/" + NET + "/join-code");
        assertThat(sent("{\"items\":[]}", client::listHubCodes)).isEqualTo("GET /api/v1/hub/codes");
        assertThat(sent("{}", client::createHubCode)).startsWith("POST /api/v1/hub/codes");
        assertThat(sent("{}", () -> client.revokeHubCode("acc_1"))).startsWith("DELETE /api/v1/hub/codes/acc_1");
    }

    @Test
    @DisplayName("[NFR-SEC-01] refusals carry the reason and retry-after; unknown fields are tolerated")
    void errors() throws Exception {
        server.enqueue(json(409, "{\"error\":{\"code\":\"CONFLICT\",\"message\":\"That username is taken\","
                + "\"details\":{\"reason\":\"username_taken\"}}}"));
        NexusApiException taken = catchThrowableOfType(NexusApiException.class, () -> client.signup("sam", SECRET));
        assertThat(taken.reason()).isEqualTo("username_taken");
        assertThat(taken.retryAfterSeconds()).isZero();
        assertThat(taken.toString()).doesNotContain(SECRET);

        server.enqueue(new MockResponse.Builder().code(429).addHeader("Content-Type", "application/json")
                .addHeader("retry-after", "120")
                .body("{\"error\":{\"code\":\"RATE_LIMITED\",\"message\":\"Too many requests\"}}").build());
        NexusApiException limited = catchThrowableOfType(NexusApiException.class, () -> client.previewJoinCode(CODE));
        assertThat(limited.isRateLimited()).isTrue();
        assertThat(limited.retryAfterSeconds()).isEqualTo(120);
        assertThat(limited.reason()).isEmpty();

        server.enqueue(json(200, "{\"networkName\":\"Home\",\"admins\":[\"priya\"],\"approveJoins\":false,\"added\":1}"));
        assertThat(client.previewJoinCode(CODE).admins).isEqualTo(List.of("priya"));
    }

    private static Device device(String id, String networkId) {
        Device d = new Device();
        d.id = id;
        d.rev = 1;
        d.networkId = networkId;
        return d;
    }

    @Test
    @DisplayName("[FR-DEV-01] the store's view of one network, and a network that is gone")
    void storeByNetwork() {
        DeviceStore store = new DeviceStore();
        store.applyDevice(device("dev_1", NET));
        store.applyDevice(device("dev_2", OTHER));
        Group g = new Group();
        g.id = "grp_1";
        g.networkId = OTHER;
        g.deviceIds = List.of("dev_2");
        store.replaceGroups(List.of(g));

        assertThat(store.snapshot().only(NET).devices).extracting(d -> d.id).containsExactly("dev_1");
        assertThat(store.snapshot().only(NET).groups).isEmpty();
        assertThat(store.snapshot().only(OTHER).groups).containsOnlyKeys("grp_1");
        assertThat(store.snapshot().only(null).devices).as("no choice yet: nothing networked").isEmpty();

        store.removeNetwork(OTHER);
        assertThat(store.snapshot().devices).extracting(d -> d.id).containsExactly("dev_1");
        assertThat(store.snapshot().groups).isEmpty();

        DeviceStore old = new DeviceStore();
        old.applyDevice(device("dev_3", null));
        assertThat(old.snapshot().only(null).devices).as("a hub without networks").hasSize(1);
    }
}
