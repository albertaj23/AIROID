package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;

import com.google.gson.JsonParser;
import com.nexus.core.dto.Capability;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.CommandRequest;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.DeviceListResponse;
import com.nexus.core.present.ControlSpec;
import com.nexus.core.present.DevicePresenter;
import com.nexus.core.testing.Fixtures;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import mockwebserver3.MockResponse;
import mockwebserver3.MockWebServer;
import mockwebserver3.RecordedRequest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** Tolerant response parsing (ADR-0007, AND-003): a newer hub's capability type degrades alone. */
class ForwardCompatibilityTest {
    private static final String DOOR = "dev_01JF8Z3W5Q9V2K7M4N6P8R0003";
    private static final String LIGHT = "dev_01JF8Z3W5Q9V2K7M4N6P8R0001";

    private MockWebServer server;
    private ApiClient api;

    @BeforeEach
    void setUp() throws Exception {
        server = new MockWebServer();
        server.start();
        String token = "test-" + UUID.randomUUID();
        api = new ApiClient(ServerConfig.of(server.getHostName(), server.getPort()), () -> token);
    }

    @AfterEach
    void tearDown() {
        server.close();
    }

    private static MockResponse json(int code, String body) {
        return new MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body).build();
    }

    @Test
    @DisplayName("[FR-UI-04] the forward fixture loads through ApiClient: unknown capability type -> unsupported, the rest intact")
    void unknownCapabilityThroughApiClient() throws Exception {
        server.enqueue(json(200, Fixtures.forward("DeviceListResponse.unknown_capability")));
        List<Device> devices = api.listDevicesWithState();

        assertThat(devices).extracting(d -> d.id).containsExactly(DOOR, LIGHT);
        Device door = devices.get(0);
        assertThat(door.type).as("unknown device type kept as sent").isEqualTo("door");
        assertThat(door.state.reported).containsEntry("power", true);
        assertThat(door.capabilities).hasSize(2);
        Capability power = door.capabilities.get(0);
        Capability action = door.capabilities.get(1);
        assertThat(power.type).isEqualTo("boolean");
        assertThat(power.isSupported()).isTrue();
        assertThat(action.name).isEqualTo("open_close");
        assertThat(action.label).isEqualTo("Open / close");
        assertThat(action.type).isEqualTo(Capability.UNSUPPORTED);
        assertThat(action.originalType).isEqualTo("action");
        assertThat(action.isSupported()).isFalse();

        List<ControlSpec> specs = ControlSpec.forCapabilities(door.capabilities);
        assertThat(specs).extracting(s -> s.kind).containsExactly(ControlSpec.Kind.SWITCH, ControlSpec.Kind.UNSUPPORTED);
        assertThat(specs.get(1).originalType).isEqualTo("action");
        assertThat(DevicePresenter.rows(devices, null, null)).as("an unknown device type is grouped as generic")
                .extracting(r -> r.isHeader() ? "h:" + r.header : r.device.id)
                .containsExactly("h:light", LIGHT, "h:generic", DOOR);
        assertThat(DevicePresenter.effectiveType(door)).isEqualTo("generic");
        assertThat(DevicePresenter.isUnknownType(door)).isTrue();
    }

    @Test
    @DisplayName("[FR-UI-05] the known capability of that device still works: set power=false is sent")
    void knownCapabilityStillCommands() throws Exception {
        server.enqueue(json(200, Fixtures.forward("DeviceListResponse.unknown_capability")));
        Device door = api.listDevicesWithState().get(0);
        server.takeRequest(5, TimeUnit.SECONDS);
        server.enqueue(json(200, Fixtures.json("CommandRecord.succeeded")));
        CommandRecord r = api.submitCommand(door.id, CommandRequest.set(door.capabilities.get(0).name, false));
        assertThat(r.status).isEqualTo("succeeded");
        RecordedRequest sent = server.takeRequest(5, TimeUnit.SECONDS);
        assertThat(sent.getTarget()).isEqualTo("/api/v1/devices/" + DOOR + "/commands");
        assertThat(JsonParser.parseString(sent.getBody().utf8()).getAsJsonObject().get("value").getAsBoolean()).isFalse();
    }

    @Test
    @DisplayName("[FR-UI-04] a capability whose fields cannot be read degrades alone (known or unknown type)")
    void unreadableFieldsDegradeAlone() throws Exception {
        String body = "{\"items\":[{\"id\":\"" + LIGHT + "\",\"name\":\"L\",\"type\":\"light\",\"status\":\"online\","
                + "\"connection\":\"simulator\",\"metadata\":{},\"adapterConfig\":{},\"groupIds\":[],\"rev\":1,"
                + "\"createdAt\":\"2026-12-23T10:15:10.123Z\",\"updatedAt\":\"2026-12-23T10:15:10.123Z\",\"capabilities\":["
                + "{\"name\":\"power\",\"type\":\"boolean\",\"writable\":true},"
                + "{\"name\":\"hue\",\"type\":\"color\",\"writable\":true,\"min\":{\"h\":0},\"values\":[{\"x\":1}],\"step\":\"fine\"},"
                + "{\"name\":\"level\",\"type\":\"integer\",\"writable\":true,\"min\":\"low\"},"
                + "{\"name\":\"future\",\"writable\":true},"
                + "\"not-an-object\""
                + "],\"futureField\":{\"nested\":[1,2,3]}}]}";
        server.enqueue(json(200, body));
        Device d = api.listDevicesWithState().get(0);
        assertThat(d.capabilities).extracting(c -> c.name).containsExactly("power", "hue", "level", "future", null);
        assertThat(d.capabilities).extracting(c -> c.type).containsExactly("boolean",
                Capability.UNSUPPORTED, Capability.UNSUPPORTED, Capability.UNSUPPORTED, Capability.UNSUPPORTED);
        assertThat(ControlSpec.forCapabilities(d.capabilities)).extracting(s -> s.kind).containsExactly(
                ControlSpec.Kind.SWITCH, ControlSpec.Kind.UNSUPPORTED, ControlSpec.Kind.UNSUPPORTED, ControlSpec.Kind.UNSUPPORTED);
    }

    @Test
    @DisplayName("[FR-UI-04] an unsupported capability is written back exactly as received")
    void unsupportedRoundTripsVerbatim() {
        String fixture = Fixtures.forward("DeviceListResponse.unknown_capability");
        DeviceListResponse r = Json.fromJson(fixture, DeviceListResponse.class);
        assertThat(JsonParser.parseString(Json.toJson(r))).isEqualTo(JsonParser.parseString(fixture));
    }
}
