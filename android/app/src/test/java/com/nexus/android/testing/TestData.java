package com.nexus.android.testing;

import com.nexus.core.Json;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.ErrorBody;
import com.nexus.core.dto.EventPage;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.SimulatorProfile;

/** Contract-shaped test data (mirrors contracts/fixtures/valid). */
public final class TestData {
    private TestData() {}

    public static final String LIGHT = "dev_01JF8Z3W5Q9V2K7M4N6P8R0001";
    public static final String SENSOR = "dev_01JF8Z3W5Q9V2K7M4N6P8R0002";
    public static final String GROUP = "grp_01JF8Z3W5Q9V2K7M4N6P8R0001";

    /** A light with every writable capability kind plus a read-only one. */
    public static Device light() {
        return Json.fromJson("{\"id\":\"" + LIGHT + "\",\"name\":\"Bedroom Light\",\"type\":\"light\",\"status\":\"online\","
                + "\"connection\":\"simulator\",\"capabilities\":["
                + "{\"name\":\"power\",\"label\":\"Power\",\"type\":\"boolean\",\"writable\":true},"
                + "{\"name\":\"brightness\",\"label\":\"Brightness\",\"type\":\"integer\",\"min\":0,\"max\":100,\"step\":1,\"unit\":\"%\",\"writable\":true},"
                + "{\"name\":\"mode\",\"type\":\"enum\",\"values\":[\"eco\",\"comfort\",\"boost\"],\"writable\":true},"
                + "{\"name\":\"display_text\",\"type\":\"string\",\"maxLength\":64,\"writable\":true},"
                + "{\"name\":\"power_w\",\"label\":\"Power draw\",\"type\":\"number\",\"unit\":\"W\",\"writable\":false}],"
                + "\"metadata\":{\"room\":\"bedroom\"},\"adapterConfig\":{\"profile\":\"light\"},\"groupIds\":[\"" + GROUP + "\"],"
                + "\"rev\":2,\"createdAt\":\"2026-12-23T10:15:10.123Z\",\"updatedAt\":\"2026-12-23T10:15:20.123Z\","
                + "\"state\":{\"deviceId\":\"" + LIGHT + "\",\"version\":7,\"reported\":{\"power\":true,\"brightness\":40,\"mode\":\"eco\","
                + "\"display_text\":\"hi\",\"power_w\":4.5},\"desired\":{},\"updatedAt\":\"2026-12-23T10:15:31.123Z\"}}", Device.class);
    }

    public static Device sensor() {
        return Json.fromJson("{\"id\":\"" + SENSOR + "\",\"name\":\"Hall Sensor\",\"type\":\"sensor\",\"status\":\"offline\","
                + "\"connection\":\"simulator\",\"capabilities\":[{\"name\":\"temperature_c\",\"type\":\"number\",\"min\":-40,\"max\":85,"
                + "\"step\":0.1,\"unit\":\"°C\",\"writable\":false}],\"metadata\":{},\"adapterConfig\":{\"profile\":\"sensor\"},"
                + "\"groupIds\":[],\"rev\":1,\"createdAt\":\"2026-12-23T10:15:11.123Z\",\"updatedAt\":\"2026-12-23T10:15:11.123Z\","
                + "\"state\":{\"deviceId\":\"" + SENSOR + "\",\"version\":3,\"reported\":{\"temperature_c\":21.5},\"desired\":{},"
                + "\"updatedAt\":\"2026-12-23T10:15:33.123Z\"}}", Device.class);
    }

    public static Group group() {
        return Json.fromJson("{\"id\":\"" + GROUP + "\",\"name\":\"Bedroom\",\"deviceIds\":[\"" + LIGHT + "\"],"
                + "\"createdAt\":\"2026-12-23T10:15:05.123Z\",\"updatedAt\":\"2026-12-23T10:15:06.123Z\"}", Group.class);
    }

    public static final String KITCHEN = "grp_01JF8Z3W5Q9V2K7M4N6P8R0002";

    /** A second group, "Kitchen", holding the sensor. */
    public static Group kitchen() {
        return Json.fromJson("{\"id\":\"" + KITCHEN + "\",\"name\":\"Kitchen\",\"deviceIds\":[\"" + SENSOR + "\"],"
                + "\"createdAt\":\"2026-12-23T10:15:05.123Z\",\"updatedAt\":\"2026-12-23T10:15:06.123Z\"}", Group.class);
    }

    public static SimulatorProfile lightProfile() {
        return Json.fromJson("{\"profile\":\"light\",\"type\":\"light\",\"defaultName\":\"Simulated Light\",\"capabilities\":["
                + "{\"name\":\"power\",\"type\":\"boolean\",\"writable\":true}],\"defaultState\":{\"power\":false},"
                + "\"defaultConfig\":{\"latencyMs\":50}}", SimulatorProfile.class);
    }

    public static CommandRecord command(String id, String status, String errorMessage) {
        CommandRecord r = new CommandRecord();
        r.id = id;
        r.deviceId = LIGHT;
        r.status = status;
        r.createdAt = "2026-12-23T10:15:40.123Z";
        if (errorMessage != null) {
            r.error = new ErrorBody();
            r.error.code = "DEVICE_OFFLINE";
            r.error.message = errorMessage;
        }
        return r;
    }

    public static EventPage events(int from, int count, String nextCursor) {
        StringBuilder sb = new StringBuilder("{\"items\":[");
        for (int i = 0; i < count; i++) {
            if (i > 0) sb.append(',');
            sb.append(String.format(java.util.Locale.ROOT,
                    "{\"id\":\"evt_%026d\",\"type\":\"device.state_changed\",\"deviceId\":\"%s\",\"payload\":{\"n\":%d},"
                            + "\"timestamp\":\"2026-12-23T10:15:41.123Z\"}", from + i, LIGHT, from + i));
        }
        sb.append(']');
        if (nextCursor != null) sb.append(",\"nextCursor\":\"").append(nextCursor).append('"');
        return Json.fromJson(sb.append('}').toString(), EventPage.class);
    }

    public static com.nexus.core.dto.User user(String id, String username, String role) {
        com.nexus.core.dto.User u = new com.nexus.core.dto.User();
        u.id = id;
        u.username = username;
        u.role = role;
        u.createdAt = "2026-12-23T10:15:01.123Z";
        return u;
    }

    public static com.nexus.core.dto.SessionSummary session(String id, String clientType, boolean current) {
        com.nexus.core.dto.SessionSummary s = new com.nexus.core.dto.SessionSummary();
        s.id = id;
        s.clientType = clientType;
        s.createdAt = "2026-12-23T10:15:10.123Z";
        s.lastSeenAt = "2026-12-23T10:20:00.000Z";
        s.expiresAt = "2027-01-22T10:20:00.000Z";
        s.current = current;
        return s;
    }
}
