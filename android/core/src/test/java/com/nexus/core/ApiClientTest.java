package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.google.gson.JsonParser;
import com.nexus.core.dto.ApproveCandidateRequest;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.CommandRequest;
import com.nexus.core.dto.CreateDeviceRequest;
import com.nexus.core.dto.CreateGroupRequest;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.LoginRequest;
import com.nexus.core.dto.LoginResponse;
import com.nexus.core.dto.ScanRequest;
import com.nexus.core.dto.SetGroupMembersRequest;
import com.nexus.core.dto.UpdateDeviceRequest;
import com.nexus.core.dto.UpdateGroupRequest;
import com.nexus.core.testing.Fixtures;
import java.io.IOException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import mockwebserver3.Dispatcher;
import mockwebserver3.MockResponse;
import mockwebserver3.MockWebServer;
import mockwebserver3.RecordedRequest;
import mockwebserver3.SocketEffect;
import okhttp3.OkHttpClient;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class ApiClientTest {
    private MockWebServer server;
    private ApiClient client;
    private final AtomicReference<String> token = new AtomicReference<>();

    @BeforeEach
    void setUp() throws IOException {
        server = new MockWebServer();
        server.start();
        token.set("test-" + UUID.randomUUID());
        client = new ApiClient(ServerConfig.of(server.getHostName(), server.getPort()), token::get, fastClient());
    }

    @AfterEach
    void tearDown() {
        server.close();
    }

    private static OkHttpClient fastClient() {
        return new OkHttpClient.Builder()
                .connectTimeout(Duration.ofSeconds(2))
                .readTimeout(Duration.ofMillis(500))
                .build();
    }

    private static MockResponse json(int code, String body) {
        return new MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body).build();
    }

    private void respondAlways(MockResponse r) {
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                return r;
            }
        });
    }

    private RecordedRequest take() throws InterruptedException {
        RecordedRequest r = server.takeRequest(5, TimeUnit.SECONDS);
        assertThat(r).as("request reached the server").isNotNull();
        return r;
    }

    // ------------------------------------------------------------------ routes + auth header

    private interface Op {
        void run() throws NexusException;
    }

    private record Route(String method, String target, Op op) {}

    @Test
    @DisplayName("[FR-UI-02] covers all 26 contract operations with the right method and path")
    void allRoutes() throws Exception {
        String d = "dev_01JF8Z3W5Q9V2K7M4N6P8R0001";
        String g = "grp_01JF8Z3W5Q9V2K7M4N6P8R0001";
        String c = "cmd_01JF8Z3W5Q9V2K7M4N6P8R0001";
        String k = "cand_01JF8Z3W5Q9V2K7M4N6P8R0001";
        List<Route> routes = new ArrayList<>(List.of(
                new Route("GET", "/api/v1/health", client::health),
                new Route("GET", "/api/v1/server/info", client::serverInfo),
                new Route("POST", "/api/v1/auth/login", () -> client.login(LoginRequest.android("admin", "pw"))),
                new Route("POST", "/api/v1/auth/logout", client::logout),
                new Route("GET", "/api/v1/auth/me", client::me),
                new Route("GET", "/api/v1/devices?include=state", client::listDevicesWithState),
                new Route("POST", "/api/v1/devices", () -> client.createDevice(Fixtures.read("CreateDeviceRequest.minimal", CreateDeviceRequest.class))),
                new Route("GET", "/api/v1/devices/" + d, () -> client.getDevice(d)),
                new Route("PATCH", "/api/v1/devices/" + d, () -> client.updateDevice(d, Fixtures.read("UpdateDeviceRequest.rename", UpdateDeviceRequest.class))),
                new Route("DELETE", "/api/v1/devices/" + d, () -> client.deleteDevice(d)),
                new Route("GET", "/api/v1/devices/" + d + "/state", () -> client.getDeviceState(d)),
                new Route("POST", "/api/v1/devices/" + d + "/commands", () -> client.executeCommand(d, CommandRequest.toggle("power"))),
                new Route("GET", "/api/v1/devices/" + d + "/commands?limit=20&before=" + c, () -> client.listDeviceCommands(d, 20, c)),
                new Route("GET", "/api/v1/commands/" + c, () -> client.getCommand(c)),
                new Route("GET", "/api/v1/groups", client::listGroups),
                new Route("POST", "/api/v1/groups", () -> client.createGroup(Fixtures.read("CreateGroupRequest.basic", CreateGroupRequest.class))),
                new Route("PATCH", "/api/v1/groups/" + g, () -> client.updateGroup(g, Fixtures.read("UpdateGroupRequest.rename", UpdateGroupRequest.class))),
                new Route("DELETE", "/api/v1/groups/" + g, () -> client.deleteGroup(g)),
                new Route("PUT", "/api/v1/groups/" + g + "/members", () -> client.setGroupMembers(g, Fixtures.read("SetGroupMembersRequest.basic", SetGroupMembersRequest.class))),
                new Route("POST", "/api/v1/discovery/scan", () -> client.scanDiscovery(Fixtures.read("ScanRequest.simulator", ScanRequest.class))),
                new Route("GET", "/api/v1/discovery/candidates", client::listCandidates),
                new Route("POST", "/api/v1/discovery/candidates/" + k + "/approve", () -> client.approveCandidate(k, Fixtures.read("ApproveCandidateRequest.rename", ApproveCandidateRequest.class))),
                new Route("POST", "/api/v1/discovery/candidates/" + k + "/reject", () -> client.rejectCandidate(k)),
                new Route("GET", "/api/v1/events?limit=50&deviceId=" + d, () -> client.listEvents(50, null, d, null)),
                new Route("GET", "/api/v1/simulator/profiles", client::simulatorProfiles),
                new Route("POST", "/api/v1/simulator/devices/" + d + "/connectivity", () -> client.setSimulatorConnectivity(d, false))));
        assertThat(routes).hasSize(26);
        respondAlways(json(200, "{}"));
        for (Route r : routes) {
            r.op().run();
            RecordedRequest req = take();
            assertThat(req.getMethod() + " " + req.getTarget()).isEqualTo(r.method() + " " + r.target());
            assertThat(req.getHeaders().get("Authorization")).as("Bearer on %s", r.target()).isEqualTo("Bearer " + token.get());
        }
    }

    @Test
    @DisplayName("[NFR-SEC-01] sends the current Bearer token on every request and none when logged out")
    void bearerHeader() throws Exception {
        respondAlways(json(200, Fixtures.json("HealthResponse.ok")));
        client.health();
        assertThat(take().getHeaders().get("Authorization")).isEqualTo("Bearer " + token.get());
        token.set("rotated-" + UUID.randomUUID());
        client.health();
        assertThat(take().getHeaders().get("Authorization")).isEqualTo("Bearer " + token.get());
        token.set(null);
        assertThat(client.health().status).isEqualTo("ok");
        assertThat(take().getHeaders().get("Authorization")).isNull();
    }

    @Test
    @DisplayName("[FR-AUTH-01] login sends clientType android and returns the token from the fixture")
    void login() throws Exception {
        respondAlways(json(200, Fixtures.json("LoginResponse.android")));
        LoginResponse r = client.login(LoginRequest.android("admin", "pw-" + UUID.randomUUID()));
        assertThat(r.token).isNotBlank();
        assertThat(r.session.clientType).isEqualTo("android");
        assertThat(JsonParser.parseString(take().getBody().utf8()).getAsJsonObject().get("clientType").getAsString()).isEqualTo("android");
    }

    @Test
    @DisplayName("[FR-CMD-01] executeCommand posts the contract body and parses the final record")
    void command() throws Exception {
        respondAlways(json(200, Fixtures.json("CommandRecord.succeeded")));
        CommandRecord r = client.executeCommand("dev_01JF8Z3W5Q9V2K7M4N6P8R0001", CommandRequest.set("brightness", 80L));
        assertThat(r.status).isEqualTo("succeeded");
        assertThat(r.resultVersion).isEqualTo(8L);
        assertThat(JsonParser.parseString(take().getBody().utf8())).isEqualTo(JsonParser.parseString(Fixtures.json("SetCommand.brightness")));
    }

    @Test
    @DisplayName("[FR-RT-04] the snapshot request uses include=state and parses the fixture")
    void snapshot() throws Exception {
        respondAlways(json(200, Fixtures.json("DeviceListResponse.with_state")));
        List<Device> devices = client.listDevicesWithState();
        assertThat(devices).hasSize(2);
        assertThat(devices.get(0).state.version).isEqualTo(7);
    }

    // ------------------------------------------------------------------ error mapping

    @Test
    @DisplayName("[FR-CMD-03] a contract error body maps to NexusApiException with status, code, message, details")
    void contractError() {
        respondAlways(json(422, Fixtures.json("ErrorResponse.read_only")));
        NexusApiException e = catchThrowableOfType(NexusApiException.class,
                () -> client.executeCommand("dev_01JF8Z3W5Q9V2K7M4N6P8R0002", CommandRequest.set("temperature_c", 3L)));
        assertThat(e.status()).isEqualTo(422);
        assertThat(e.code()).isEqualTo("CAPABILITY_READ_ONLY");
        assertThat(e.getMessage()).isEqualTo("Capability temperature_c is read-only");
        assertThat(e.details()).containsEntry("commandId", "cmd_01JF8Z3W5Q9V2K7M4N6P8R0001");
        assertThat(e.isUnauthenticated()).isFalse();
    }

    @Test
    @DisplayName("[FR-DEV-01] validation errors keep their details.issues")
    void validationError() {
        respondAlways(json(400, Fixtures.json("ErrorResponse.validation")));
        NexusApiException e = catchThrowableOfType(NexusApiException.class,
                () -> client.createDevice(Fixtures.read("CreateDeviceRequest.minimal", CreateDeviceRequest.class)));
        assertThat(e.status()).isEqualTo(400);
        assertThat(e.code()).isEqualTo("VALIDATION_FAILED");
        assertThat(e.details().get("issues")).isInstanceOf(List.class);
        @SuppressWarnings("unchecked")
        Map<String, Object> first = (Map<String, Object>) ((List<?>) e.details().get("issues")).get(0);
        assertThat(first).containsEntry("path", "name");
    }

    @Test
    @DisplayName("[NFR-SEC-01] 401 is reported as unauthenticated")
    void unauthorized() {
        respondAlways(json(401, "{\"error\":{\"code\":\"UNAUTHENTICATED\",\"message\":\"Session expired\"}}"));
        NexusApiException e = catchThrowableOfType(NexusApiException.class, client::me);
        assertThat(e.isUnauthenticated()).isTrue();
        assertThat(e.code()).isEqualTo("UNAUTHENTICATED");
        assertThat(e.getMessage()).isEqualTo("Session expired");
    }

    @Test
    @DisplayName("[NFR-REL-01] a non-contract error body (HTML) maps to code UNKNOWN with the status")
    void htmlError() {
        respondAlways(new MockResponse.Builder().code(502).addHeader("Content-Type", "text/html").body("<html>Bad gateway</html>").build());
        NexusApiException e = catchThrowableOfType(NexusApiException.class, client::health);
        assertThat(e.status()).isEqualTo(502);
        assertThat(e.code()).isEqualTo(NexusApiException.UNKNOWN);
        assertThat(e.getMessage()).isEqualTo("HTTP 502");
        assertThat(e.details()).isEmpty();
    }

    @Test
    @DisplayName("[NFR-REL-01] an empty error body or a JSON body without error.code maps to UNKNOWN")
    void emptyAndWrongShapeErrors() {
        respondAlways(new MockResponse.Builder().code(500).build());
        assertThat(catchThrowableOfType(NexusApiException.class, client::health).code()).isEqualTo(NexusApiException.UNKNOWN);
        respondAlways(json(404, "{\"message\":\"not here\"}"));
        NexusApiException e = catchThrowableOfType(NexusApiException.class, () -> client.getDevice("dev_x"));
        assertThat(e.status()).isEqualTo(404);
        assertThat(e.code()).isEqualTo(NexusApiException.UNKNOWN);
        respondAlways(json(401, ""));
        assertThat(catchThrowableOfType(NexusApiException.class, client::me).isUnauthenticated()).isTrue();
    }

    @Test
    @DisplayName("[NFR-REL-01] a malformed or empty 2xx body is INVALID_RESPONSE, not a connectivity error")
    void malformedSuccess() {
        respondAlways(json(200, "{not json"));
        NexusApiException e = catchThrowableOfType(NexusApiException.class, client::health);
        assertThat(e.code()).isEqualTo(NexusApiException.INVALID_RESPONSE);
        respondAlways(json(200, ""));
        assertThat(catchThrowableOfType(NexusApiException.class, client::health).code()).isEqualTo(NexusApiException.INVALID_RESPONSE);
        respondAlways(json(200, "[1,2]"));
        assertThat(catchThrowableOfType(NexusApiException.class, client::health).code()).isEqualTo(NexusApiException.INVALID_RESPONSE);
    }

    @Test
    @DisplayName("[FR-AUTH-04] 204 responses complete without a body")
    void noContent() throws Exception {
        respondAlways(new MockResponse.Builder().code(204).build());
        client.logout();
        client.deleteDevice("dev_01JF8Z3W5Q9V2K7M4N6P8R0001");
        assertThat(take().getMethod()).isEqualTo("POST");
        assertThat(take().getMethod()).isEqualTo("DELETE");
    }

    // ------------------------------------------------------------------ connectivity

    @Test
    @DisplayName("[SRS-8.2] a refused connection maps to ConnectivityException")
    void refused() throws IOException {
        int port = server.getPort();
        String host = server.getHostName();
        server.close();
        ApiClient dead = new ApiClient(ServerConfig.of(host, port), token::get, fastClient());
        assertThatThrownBy(dead::health).isInstanceOf(ConnectivityException.class).hasMessageStartingWith("Cannot reach the server");
    }

    @Test
    @DisplayName("[SRS-8.2] a read timeout maps to ConnectivityException")
    void timeout() {
        respondAlways(new MockResponse.Builder().code(200).body("{}").headersDelay(3, TimeUnit.SECONDS).build());
        assertThatThrownBy(client::health).isInstanceOf(ConnectivityException.class);
    }

    @Test
    @DisplayName("[SRS-8.2] a connection dropped before the response maps to ConnectivityException")
    void droppedBeforeResponse() {
        respondAlways(new MockResponse.Builder().onResponseStart(SocketEffect.ShutdownConnection.INSTANCE).build());
        assertThatThrownBy(client::health).isInstanceOf(ConnectivityException.class);
    }

    @Test
    @DisplayName("[SRS-8.2] a connection dropped mid-body maps to ConnectivityException, not a parse error")
    void droppedMidBody() {
        String big = Fixtures.json("DeviceListResponse.with_state");
        respondAlways(new MockResponse.Builder()
                .code(200)
                .addHeader("Content-Type", "application/json")
                .body(big)
                .throttleBody(64, 1, TimeUnit.MILLISECONDS)
                .onResponseBody(new SocketEffect.CloseSocket())
                .build());
        assertThatThrownBy(client::listDevicesWithState).isInstanceOf(ConnectivityException.class);
    }
}
