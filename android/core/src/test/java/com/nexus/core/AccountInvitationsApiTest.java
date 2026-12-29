package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.nexus.core.dto.AccountLink;
import com.nexus.core.dto.User;
import com.nexus.core.dto.UserList;
import java.io.IOException;
import java.util.concurrent.TimeUnit;
import mockwebserver3.MockResponse;
import mockwebserver3.MockWebServer;
import mockwebserver3.RecordedRequest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** AND-007: the invitation, join, reset and Google operations of ADR-0014 against MockWebServer. */
class AccountInvitationsApiTest {
    private static final String USER_ID = "usr_01JF8Z3W5Q9V2K7M4N6P8R0002";
    private static final String TOKEN = "tok_abcdefghijklmnopqrstuvwxyz0123456789ABC";
    private static final String USER = "{\"id\":\"" + USER_ID + "\",\"username\":\"sam\",\"role\":\"member\",\"status\":\"invited\","
            + "\"email\":\"sam@example.com\",\"invitation\":{\"expiresAt\":\"2026-12-28T10:00:00.000Z\",\"delivery\":\"manual\","
            + "\"link\":\"http://hub.local:3000/join/" + TOKEN + "\"},\"createdAt\":\"2026-12-26T10:00:00.000Z\"}";
    private static final String LOGIN = "{\"user\":" + USER + ",\"session\":{\"id\":\"ses_01JF8Z3W5Q9V2K7M4N6P8R0001\","
            + "\"clientType\":\"android\",\"expiresAt\":\"2027-01-25T10:00:00.000Z\"},\"token\":\"fake-session-token\"}";
    private static final String INFO = "{\"name\":\"sam\",\"email\":\"sam@example.com\",\"expiresAt\":\"2026-12-28T10:00:00.000Z\"}";

    private MockWebServer server;
    private ApiClient client;

    private interface Op {
        void run() throws NexusException;
    }

    @BeforeEach
    void setUp() throws IOException {
        server = new MockWebServer();
        server.start();
        client = new ApiClient(ServerConfig.of(server.getHostName(), server.getPort()), () -> "fake-token");
    }

    @AfterEach
    void tearDown() {
        server.close();
    }

    private void respond(int status, String body) {
        MockResponse.Builder b = new MockResponse.Builder().code(status);
        if (body != null) b.addHeader("Content-Type", "application/json").body(body);
        server.enqueue(b.build());
    }

    private void respondError(int status, String code, String message) {
        respond(status, "{\"error\":{\"code\":\"" + code + "\",\"message\":\"" + message + "\",\"requestId\":\"req-1\"}}");
    }

    private RecordedRequest take(String method, String path) throws InterruptedException {
        RecordedRequest r = server.takeRequest(5, TimeUnit.SECONDS);
        assertThat(r).isNotNull();
        assertThat(r.getMethod() + " " + r.getTarget()).isEqualTo(method + " /api/v1/" + path);
        return r;
    }

    private static JsonObject json(RecordedRequest r) {
        return JsonParser.parseString(r.getBody().utf8()).getAsJsonObject();
    }

    @Test
    @DisplayName("[FR-AUTH-01] join info and join with a password or Google send exactly the contract bodies")
    void join() throws Exception {
        respond(200, INFO);
        assertThat(client.joinInfo(TOKEN).email).isEqualTo("sam@example.com");
        assertThat(json(take("POST", "auth/join/info")).keySet()).containsExactly("token");

        respond(200, LOGIN);
        assertThat(client.join(TOKEN, "a-long-password").token).isEqualTo("fake-session-token");
        JsonObject password = json(take("POST", "auth/join"));
        assertThat(password.keySet()).containsExactlyInAnyOrder("token", "password", "clientType");
        assertThat(password.get("clientType").getAsString()).isEqualTo("android");

        respond(200, LOGIN);
        client.joinWithGoogle(TOKEN, "fake-id-token");
        JsonObject google = json(take("POST", "auth/join"));
        assertThat(google.keySet()).containsExactlyInAnyOrder("token", "google", "clientType");
        assertThat(google.getAsJsonObject("google").get("idToken").getAsString()).isEqualTo("fake-id-token");
    }

    @Test
    @DisplayName("[FR-AUTH-01][NFR-SEC-02] reset info, reset and Google sign-in")
    void resetAndGoogle() throws Exception {
        respond(200, INFO);
        assertThat(client.resetInfo(TOKEN).name).isEqualTo("sam");
        take("POST", "auth/reset/info");
        respond(204, null);
        client.completeReset(TOKEN, "a-new-long-password");
        assertThat(json(take("POST", "auth/reset")).keySet()).containsExactlyInAnyOrder("token", "password");
        respond(200, LOGIN);
        client.googleSignIn("fake-id-token");
        JsonObject body = json(take("POST", "auth/google/token"));
        assertThat(body.keySet()).containsExactlyInAnyOrder("idToken", "clientType");
        assertThat(body.get("clientType").getAsString()).isEqualTo("android");
    }

    @Test
    @DisplayName("[FR-AUTH-01][FR-AUTH-04] admin: invite, resend, revoke, disable, enable, send reset, mail status")
    void admin() throws Exception {
        respond(201, USER);
        User invited = client.inviteUser("sam", "sam@example.com", "member");
        assertThat(invited.invitation.link).endsWith("/join/" + TOKEN);
        RecordedRequest create = take("POST", "users");
        assertThat(json(create).keySet()).containsExactlyInAnyOrder("username", "email", "role");
        assertThat(create.getHeaders().get("Authorization")).isEqualTo("Bearer fake-token");

        respond(200, USER);
        assertThat(client.resendInvitation(USER_ID).invitation.delivery).isEqualTo("manual");
        take("POST", "users/" + USER_ID + "/invitation");
        respond(204, null);
        client.revokeInvitation(USER_ID);
        take("DELETE", "users/" + USER_ID + "/invitation");
        respond(200, USER);
        client.disableUser(USER_ID);
        take("POST", "users/" + USER_ID + "/disable");
        respond(200, USER);
        client.enableUser(USER_ID);
        take("POST", "users/" + USER_ID + "/enable");
        respond(200, "{\"expiresAt\":\"2026-12-28T10:00:00.000Z\",\"delivery\":\"queued\"}");
        AccountLink reset = client.sendPasswordReset(USER_ID);
        assertThat(reset.link).isNull();
        take("POST", "users/" + USER_ID + "/password-reset");
        respond(200, "{\"items\":[" + USER + "],\"mail\":{\"transport\":\"none\"}}");
        UserList list = client.userList();
        assertThat(list.mail.transport).isEqualTo("none");
        assertThat(list.items).hasSize(1);
    }

    private NexusApiException failure(int status, String code, String message, Op op) {
        respondError(status, code, message);
        NexusApiException e = catchThrowableOfType(NexusApiException.class, op::run);
        assertThat(e).isNotNull();
        assertThat(e.status()).isEqualTo(status);
        assertThat(e.userMessage()).isEqualTo(message);
        return e;
    }

    @Test
    @DisplayName("[NFR-SEC-01] 403 not invited, 410 dead link and 429 keep the hub's message")
    void errors() {
        assertThat(failure(403, "FORBIDDEN", "Ask an admin to invite this email", () -> client.googleSignIn("t")).isForbidden()).isTrue();
        assertThat(failure(410, "GONE", "This link has been used or has expired", () -> client.joinInfo(TOKEN)).isGone()).isTrue();
        assertThat(failure(410, "GONE", "This link has been used or has expired", () -> client.join(TOKEN, "a-long-password")).isGone()).isTrue();
        assertThat(failure(410, "GONE", "This link has been used or has expired", () -> client.completeReset(TOKEN, "a-long-password")).isGone()).isTrue();
        assertThat(failure(429, "RATE_LIMITED", "Too many requests", () -> client.join(TOKEN, "a-long-password")).isRateLimited()).isTrue();
        assertThat(failure(429, "RATE_LIMITED", "Too many requests", () -> client.resetInfo(TOKEN)).isRateLimited()).isTrue();
    }

    @Test
    @DisplayName("[NFR-SEC-01] account links: emailed and app forms parse, everything else is refused, and the token is never printed")
    void accountUrls() {
        AccountUrl mailed = AccountUrl.parse("http://192.168.1.20:3000/join/" + TOKEN);
        assertThat(mailed.kind()).isEqualTo(AccountUrl.Kind.JOIN);
        assertThat(mailed.hub()).isEqualTo(ServerConfig.of("192.168.1.20", 3000));
        assertThat(mailed.token()).isEqualTo(TOKEN);
        assertThat(mailed.toString()).doesNotContain(TOKEN);
        assertThat(AccountUrl.parse("https://hub.example/reset/" + TOKEN).hub()).isEqualTo(ServerConfig.of(true, "hub.example", 443));

        AccountUrl app = AccountUrl.parse("nexus://reset?token=" + TOKEN);
        assertThat(app.kind()).isEqualTo(AccountUrl.Kind.RESET);
        assertThat(app.hub()).isNull();
        assertThat(AccountUrl.parse("nexus://join?token=" + TOKEN + "&url=http%3A%2F%2Fnexus.local%3A3000").hub())
                .isEqualTo(ServerConfig.of("nexus.local", 3000));

        for (String bad : new String[] {
                null, "", "hello", "nexus://connect?url=x", "nexus://join", "nexus://join?token=short",
                "nexus://join?token=" + TOKEN + "&token=" + TOKEN, "http://hub:3000/join/", "http://hub:3000/join/" + TOKEN + "/x",
                "http://user@hub:3000/join/" + TOKEN, "http://hub:3000/other/" + TOKEN, "ftp://hub/join/" + TOKEN}) {
            assertThatThrownBy(() -> AccountUrl.parse(bad)).as(bad).isInstanceOf(IllegalArgumentException.class);
        }
    }
}
