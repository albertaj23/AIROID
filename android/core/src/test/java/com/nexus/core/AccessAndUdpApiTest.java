package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.google.gson.JsonParser;
import com.nexus.core.dto.MeResponse;
import com.nexus.core.dto.UdpDeviceCredentials;
import com.nexus.core.dto.UserGroup;
import com.nexus.core.present.ProvisioningString;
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

/** AND-008: user groups (ADR-0015), UDP provisioning (ADR-0013), email and Google link against MockWebServer. */
class AccessAndUdpApiTest {
    private static final String ID = "ugr_01JF8Z3W5Q9V2K7M4N6P8R0001";
    private static final String USER = "usr_01JF8Z3W5Q9V2K7M4N6P8R0002";
    private static final String DEVICE = "dev_01JF8Z3W5Q9V2K7M4N6P8R0001";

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

    private void enqueue(int code, String body) {
        MockResponse.Builder r = new MockResponse.Builder().code(code).addHeader("Content-Type", "application/json");
        if (body != null) r.body(body);
        server.enqueue(r.build());
    }

    /** Takes the request and checks its line and (when given) its JSON body. */
    private void expect(String line, String body) throws InterruptedException {
        RecordedRequest r = server.takeRequest(5, TimeUnit.SECONDS);
        assertThat(r).isNotNull();
        assertThat(r.getMethod() + " " + r.getTarget()).isEqualTo(line);
        assertThat(r.getHeaders().get("Authorization")).startsWith("Bearer test-");
        if (body != null) assertThat(JsonParser.parseString(r.getBody().utf8())).isEqualTo(JsonParser.parseString(body));
    }

    @Test
    @DisplayName("[FR-AUTH-01][NFR-SEC-01] the user-group calls use the ADR-0015 routes and bodies")
    void userGroups() throws Exception {
        enqueue(200, Fixtures.json("UserGroupList.basic"));
        assertThat(api.listUserGroups()).isNotEmpty();
        expect("GET /api/v1/user-groups", null);

        enqueue(201, Fixtures.json("UserGroup.basic"));
        UserGroup g = api.createUserGroup("Family", null);
        assertThat(g.id).isNotBlank();
        expect("POST /api/v1/user-groups", "{\"name\":\"Family\"}");

        enqueue(200, Fixtures.json("UserGroup.basic"));
        api.updateUserGroup(ID, "Kids", "");
        expect("PATCH /api/v1/user-groups/" + ID, "{\"name\":\"Kids\",\"description\":\"\"}");

        enqueue(200, Fixtures.json("UserGroup.basic"));
        api.setUserGroupMembers(ID, List.of(USER));
        expect("PUT /api/v1/user-groups/" + ID + "/members", "{\"userIds\":[\"" + USER + "\"]}");

        enqueue(200, Fixtures.json("UserGroup.basic"));
        api.setUserGroupGrants(ID, List.of());
        expect("PUT /api/v1/user-groups/" + ID + "/grants", "{\"deviceGroupIds\":[]}");

        enqueue(204, null);
        api.deleteUserGroup(ID);
        expect("DELETE /api/v1/user-groups/" + ID, null);

        enqueue(403, "{\"error\":{\"code\":\"FORBIDDEN\",\"message\":\"Admin only\"}}");
        NexusApiException member = catchThrowableOfType(NexusApiException.class, () -> api.listUserGroups());
        assertThat(member.isForbidden()).isTrue();
    }

    @Test
    @DisplayName("[FR-DEV-01][NFR-SEC-02] provision, rotate and revoke; the setup line carries the credentials")
    void udp() throws Exception {
        enqueue(201, Fixtures.json("UdpDeviceCredentials.direct"));
        UdpDeviceCredentials c = api.provisionUdpDevice("Porch", "light", "direct");
        expect("POST /api/v1/devices/udp/provision", "{\"name\":\"Porch\",\"type\":\"light\",\"via\":\"direct\"}");
        assertThat(ProvisioningString.of(c)).isEqualTo(
                "nxu1:" + c.device.id + ":" + c.key + ":direct:" + c.connect.host + ":" + c.connect.port);

        c.connect.mode = "relay";
        c.connect.host = "fe80::1";
        c.connect.hubId = "0123456789abcdef0123456789abcdef";
        assertThat(ProvisioningString.of(c))
                .endsWith(":relay:[fe80::1]:" + c.connect.port + ":0123456789abcdef0123456789abcdef");

        enqueue(200, Fixtures.json("UdpDeviceCredentials.direct"));
        api.rotateUdpDeviceKey(DEVICE);
        expect("POST /api/v1/devices/" + DEVICE + "/udp/rotate-key", null);

        enqueue(204, null);
        api.revokeUdpDeviceKey(DEVICE);
        expect("DELETE /api/v1/devices/" + DEVICE + "/udp/key", null);
    }

    @Test
    @DisplayName("[FR-AUTH-01] link and unlink Google, set a missing email, and read access from /auth/me")
    void account() throws Exception {
        enqueue(200, Fixtures.json("LinkGoogleResponse.linked"));
        api.linkGoogle("id-token", "pw-now");
        expect("POST /api/v1/auth/google/link", "{\"idToken\":\"id-token\",\"currentPassword\":\"pw-now\"}");

        enqueue(200, "{\"linked\":true}");
        api.linkGoogle("id-token", null);
        expect("POST /api/v1/auth/google/link", "{\"idToken\":\"id-token\"}");

        enqueue(204, null);
        api.unlinkGoogle();
        expect("DELETE /api/v1/auth/google/link", null);

        enqueue(200, "{\"id\":\"" + USER + "\",\"username\":\"sam\",\"role\":\"member\",\"email\":\"sam@example.com\"}");
        assertThat(api.updateUserEmail(USER, "sam@example.com").email).isEqualTo("sam@example.com");
        expect("PATCH /api/v1/users/" + USER, "{\"email\":\"sam@example.com\"}");

        enqueue(200, "{\"user\":{\"id\":\"" + USER + "\",\"username\":\"sam\",\"role\":\"member\"},"
                + "\"access\":" + Fixtures.json("Access.member") + "}");
        MeResponse me = api.me();
        assertThat(me.access.admin).isFalse();
        assertThat(me.access.deviceGroupIds).isNotNull();
    }
}
