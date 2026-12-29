package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.nexus.core.dto.LoginResponse;
import com.nexus.core.dto.SessionSummary;
import com.nexus.core.dto.SetupStatus;
import com.nexus.core.dto.User;
import com.nexus.core.testing.Fixtures;
import java.io.IOException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import mockwebserver3.Dispatcher;
import mockwebserver3.MockResponse;
import mockwebserver3.MockWebServer;
import mockwebserver3.RecordedRequest;
import okhttp3.OkHttpClient;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * AND-004: the 11 account operations that remain from contract 1.2.0 (ADR-0008) against MockWebServer — method,
 * path, body and Bearer header, parsing of the golden fixtures, and every error the UI must show
 * with the hub's own message (403, 404, 409, 429, 400 with issues).
 */
class AccountsApiTest {
    private static final String USER = "usr_01JF8Z3W5Q9V2K7M4N6P8R0002";
    private static final String SESSION = "ses_01JF8Z3W5Q9V2K7M4N6P8R0002";

    private MockWebServer server;
    private ApiClient client;
    private final AtomicReference<String> token = new AtomicReference<>();

    @BeforeEach
    void setUp() throws IOException {
        server = new MockWebServer();
        server.start();
        token.set("test-" + UUID.randomUUID());
        OkHttpClient http = new OkHttpClient.Builder()
                .connectTimeout(Duration.ofSeconds(2))
                .readTimeout(Duration.ofSeconds(2))
                .build();
        client = new ApiClient(ServerConfig.of(server.getHostName(), server.getPort()), token::get, http);
    }

    @AfterEach
    void tearDown() {
        server.close();
    }

    private static MockResponse json(int code, String body) {
        return new MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body).build();
    }

    private static MockResponse error(int status, String code, String message) {
        return json(status, "{\"error\":{\"code\":\"" + code + "\",\"message\":\"" + message + "\",\"requestId\":\"req-1\"}}");
    }

    private void respond(MockResponse r) {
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

    private static JsonObject body(RecordedRequest r) {
        return JsonParser.parseString(r.getBody().utf8()).getAsJsonObject();
    }

    private interface Op {
        void run() throws NexusException;
    }

    private record Route(String method, String target, String fixture, Op op) {}

    // ------------------------------------------------------------------ routes

    @Test
    @DisplayName("[FR-AUTH-01][FR-AUTH-04] all 11 account operations use the contract method and path, with the Bearer token")
    void allAccountRoutes() throws Exception {
        List<Route> routes = new ArrayList<>(List.of(
                new Route("GET", "/api/v1/auth/setup", "SetupStatus.remote", client::setupStatus),
                new Route("POST", "/api/v1/auth/setup", "LoginResponse.android", () -> client.completeSetup("admin", "long-enough-pw", "ABCDE-12345")),
                new Route("POST", "/api/v1/auth/password", null, () -> client.changePassword("old-password", "new-password-1")),
                new Route("GET", "/api/v1/auth/sessions", "SessionList.two", client::listSessions),
                new Route("DELETE", "/api/v1/auth/sessions/" + SESSION, null, () -> client.revokeSession(SESSION)),
                new Route("POST", "/api/v1/auth/sessions/revoke-others", "RevokeOthersResponse.one", client::revokeOtherSessions),
                new Route("GET", "/api/v1/users", "UserList.two", client::listUsers),
                new Route("POST", "/api/v1/users", "User.member", () -> client.createUser("sam", "long-enough-pw", "member")),
                new Route("PATCH", "/api/v1/users/" + USER, "User.admin", () -> client.updateUserRole(USER, "admin")),
                new Route("DELETE", "/api/v1/users/" + USER, null, () -> client.deleteUser(USER)),
                new Route("POST", "/api/v1/users/" + USER + "/password", null, () -> client.resetUserPassword(USER, "new-password-1"))));
        assertThat(routes).hasSize(11);
        for (Route r : routes) {
            respond(r.fixture() == null ? new MockResponse.Builder().code(204).build() : json(200, Fixtures.json(r.fixture())));
            r.op().run();
            RecordedRequest req = take();
            assertThat(req.getMethod() + " " + req.getTarget()).isEqualTo(r.method() + " " + r.target());
            assertThat(req.getHeaders().get("Authorization")).as("Bearer on %s", r.target()).isEqualTo("Bearer " + token.get());
        }
    }

    @Test
    @DisplayName("[FR-AUTH-01] GET /auth/setup parses needsSetup and codeRequired")
    void setupStatus() throws Exception {
        respond(json(200, Fixtures.json("SetupStatus.remote")));
        SetupStatus s = client.setupStatus();
        assertThat(s.needsSetup).isTrue();
        assertThat(s.codeRequired).isTrue();
        respond(json(200, Fixtures.json("SetupStatus.done")));
        assertThat(client.setupStatus().needsSetup).isFalse();
    }

    @Test
    @DisplayName("[FR-AUTH-01] setup sends clientType android and the typed code (lower case, no dash accepted, whitespace dropped)")
    void completeSetupBody() throws Exception {
        respond(json(200, Fixtures.json("LoginResponse.android")));
        LoginResponse r = client.completeSetup("admin", "long-enough-pw", "  abcde 12345 ");
        assertThat(r.token).isNotBlank();
        JsonObject b = body(take());
        assertThat(b.get("clientType").getAsString()).isEqualTo("android");
        assertThat(b.get("username").getAsString()).isEqualTo("admin");
        assertThat(b.get("setupCode").getAsString()).isEqualTo("ABCDE12345");
        assertThat(b.keySet()).containsExactlyInAnyOrder("username", "password", "clientType", "setupCode");

        client.completeSetup("admin", "long-enough-pw", "  ");
        assertThat(body(take()).has("setupCode")).as("a blank code is omitted, not sent empty").isFalse();
    }

    @Test
    @DisplayName("[FR-AUTH-04] sessions parse with current; revoke-others returns the count")
    void sessions() throws Exception {
        respond(json(200, Fixtures.json("SessionList.two")));
        List<SessionSummary> items = client.listSessions();
        assertThat(items).hasSize(2);
        assertThat(items.get(0).current).isTrue();
        assertThat(items.get(1).clientType).isEqualTo("android");
        respond(json(200, Fixtures.json("RevokeOthersResponse.one")));
        assertThat(client.revokeOtherSessions()).isEqualTo(1);
    }

    @Test
    @DisplayName("[FR-AUTH-01] change password and reset password send only the contract fields")
    void passwordBodies() throws Exception {
        respond(new MockResponse.Builder().code(204).build());
        client.changePassword("old-password", "new-password-1");
        JsonObject b = body(take());
        assertThat(b.keySet()).containsExactlyInAnyOrder("currentPassword", "newPassword");
        client.resetUserPassword(USER, "new-password-2");
        b = body(take());
        assertThat(b.keySet()).containsExactly("newPassword");
        assertThat(b.get("newPassword").getAsString()).isEqualTo("new-password-2");
    }

    @Test
    @DisplayName("[FR-AUTH-01] users: list, create (role), change role")
    void users() throws Exception {
        respond(json(200, Fixtures.json("UserList.two")));
        List<User> users = client.listUsers();
        assertThat(users).extracting(u -> u.role).containsExactlyInAnyOrder("admin", "member");
        take();
        respond(json(201, Fixtures.json("User.member")));
        User created = client.createUser("sam", "long-enough-pw", "member");
        assertThat(created.role).isEqualTo("member");
        take();
        respond(json(200, Fixtures.json("User.admin")));
        client.updateUserRole(USER, "admin");
        JsonObject b = body(take());
        assertThat(b.keySet()).containsExactly("role");
        assertThat(b.get("role").getAsString()).isEqualTo("admin");
    }

    // ------------------------------------------------------------------ errors

    @Test
    @DisplayName("[NFR-SEC-01] a member on an admin route gets 403 FORBIDDEN with the hub's message")
    void memberForbidden() {
        respond(error(403, "FORBIDDEN", "Only an admin can do this"));
        for (Op op : List.<Op>of(client::listUsers,
                () -> client.deleteUser(USER), () -> client.updateUserRole(USER, "admin"),
                () -> client.resetUserPassword(USER, "new-password-1"), 
                () -> client.createUser("x", "long-enough-pw", "member"))) {
            NexusApiException e = catchThrowableOfType(NexusApiException.class, op::run);
            assertThat(e.status()).isEqualTo(403);
            assertThat(e.isForbidden()).isTrue();
            assertThat(e.isUnauthenticated()).as("403 must not sign the member out").isFalse();
            assertThat(e.userMessage()).isEqualTo("Only an admin can do this");
        }
    }

    @Test
    @DisplayName("[FR-AUTH-01] 403 for a wrong setup code and a wrong current password")
    void forbiddenMessages() {
        respond(error(403, "FORBIDDEN", "Setup code is missing or wrong (it is printed in the hub’s terminal)"));
        NexusApiException e = catchThrowableOfType(NexusApiException.class, () -> client.completeSetup("admin", "long-enough-pw", "WRONG-CODE0"));
        assertThat(e.isForbidden()).isTrue();
        assertThat(e.userMessage()).contains("Setup code is missing or wrong");

        respond(error(403, "FORBIDDEN", "Current password is wrong"));
        e = catchThrowableOfType(NexusApiException.class, () -> client.changePassword("nope", "new-password-1"));
        assertThat(e.userMessage()).isEqualTo("Current password is wrong");
    }

    @Test
    @DisplayName("[FR-AUTH-01] 409 CONFLICT: last admin, own account, taken username, setup already done")
    void conflicts() {
        String[][] cases = {
                {"The last admin cannot be demoted", "role"},
                {"The last admin cannot be deleted", "delete"},
                {"You cannot delete your own account", "delete"},
                {"Username \\\"sam\\\" is taken", "create"},
                {"This hub already has an account; sign in instead", "setup"},
        };
        for (String[] c : cases) {
            respond(error(409, "CONFLICT", c[0]));
            Op op = switch (c[1]) {
                case "role" -> () -> client.updateUserRole(USER, "member");
                case "delete" -> () -> client.deleteUser(USER);
                case "create" -> () -> client.createUser("sam", "long-enough-pw", "member");
                default -> () -> client.completeSetup("admin", "long-enough-pw", null);
            };
            NexusApiException e = catchThrowableOfType(NexusApiException.class, op::run);
            assertThat(e.isConflict()).isTrue();
            assertThat(e.userMessage()).isEqualTo(c[0].replace("\\\"", "\""));
        }
    }

    @Test
    @DisplayName("[NFR-SEC-01] 429 RATE_LIMITED on setup keeps the hub's retry hint")
    void rateLimited() {
        respond(error(429, "RATE_LIMITED", "Too many requests; retry in 42 s"));
        NexusApiException e = catchThrowableOfType(NexusApiException.class, () -> client.completeSetup("admin", "long-enough-pw", "ABCDE-12345"));
        assertThat(e.isRateLimited()).isTrue();
        assertThat(e.userMessage()).isEqualTo("Too many requests; retry in 42 s");
    }

    @Test
    @DisplayName("[FR-AUTH-01] 400 VALIDATION_FAILED shows the hub's message with its issues (no client-side password rule)")
    void validationIssues() {
        respond(json(400, "{\"error\":{\"code\":\"VALIDATION_FAILED\",\"message\":\"Request is invalid\",\"details\":{\"issues\":["
                + "{\"path\":\"body.password\",\"message\":\"Too small: expected string to have >=10 characters\"},"
                + "{\"path\":\"body.username\",\"message\":\"letters, digits, dot, underscore and dash only\"}]},\"requestId\":\"req-3\"}}"));
        NexusApiException e = catchThrowableOfType(NexusApiException.class, () -> client.createUser("bad name", "short", "member"));
        assertThat(e.isValidation()).isTrue();
        assertThat(e.issues()).containsExactly(
                "password: Too small: expected string to have >=10 characters",
                "username: letters, digits, dot, underscore and dash only");
        assertThat(e.userMessage()).isEqualTo("Request is invalid (password: Too small: expected string to have >=10 characters; "
                + "username: letters, digits, dot, underscore and dash only)");

        respond(json(400, Fixtures.json("ErrorResponse.validation")));
        e = catchThrowableOfType(NexusApiException.class, () -> client.changePassword("a", "b"));
        assertThat(e.userMessage()).isEqualTo("Request body is invalid (name: Required)");

        respond(error(400, "VALIDATION_FAILED", "Password must be at least 10 characters"));
        e = catchThrowableOfType(NexusApiException.class, () -> client.resetUserPassword(USER, "x"));
        assertThat(e.issues()).isEmpty();
        assertThat(e.userMessage()).isEqualTo("Password must be at least 10 characters");
    }

    @Test
    @DisplayName("[FR-AUTH-04] 404 for a session that is gone")
    void notFound() {
        respond(error(404, "NOT_FOUND", "Session " + SESSION + " not found"));
        NexusApiException e = catchThrowableOfType(NexusApiException.class, () -> client.revokeSession(SESSION));
        assertThat(e.isNotFound()).isTrue();
        assertThat(e.userMessage()).contains(SESSION);
    }

    @Test
    @DisplayName("[NFR-SEC-01] 401 on an account call is UNAUTHENTICATED (the app signs out)")
    void unauthenticated() {
        respond(error(401, "UNAUTHENTICATED", "Session expired or invalid"));
        NexusApiException e = catchThrowableOfType(NexusApiException.class, client::listSessions);
        assertThat(e.isUnauthenticated()).isTrue();
        assertThat(e.isForbidden()).isFalse();
    }

    @Test
    @DisplayName("[FR-AUTH-01] OneTimeCode.clean only strips whitespace and upper-cases; it never validates")
    void oneTimeCode() {
        assertThat(OneTimeCode.clean(null)).isEmpty();
        assertThat(OneTimeCode.clean(" abcde-12345 ")).isEqualTo("ABCDE-12345");
        assertThat(OneTimeCode.clean("abcde12345")).isEqualTo("ABCDE12345");
        assertThat(OneTimeCode.clean("ab cde\t12345")).isEqualTo("ABCDE12345");
        assertThat(OneTimeCode.clean("x")).as("too short: still sent, the hub decides").isEqualTo("X");
    }
}
