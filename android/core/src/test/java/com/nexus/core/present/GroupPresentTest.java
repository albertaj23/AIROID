package com.nexus.core.present;

import static org.assertj.core.api.Assertions.assertThat;

import com.nexus.core.Json;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.EventRecord;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.GroupCommandResponse;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** AND-005: group action availability, move detection, device.moved text and per-member results. */
class GroupPresentTest {
    private static Device device(String id, String name, String caps) {
        return Json.fromJson("{\"id\":\"" + id + "\",\"name\":\"" + name + "\",\"type\":\"light\",\"status\":\"online\",\"connection\":\"simulator\","
                + "\"capabilities\":[" + caps + "],\"metadata\":{},\"adapterConfig\":{},\"groupIds\":[],\"rev\":1,"
                + "\"createdAt\":\"2026-12-25T10:00:00.000Z\",\"updatedAt\":\"2026-12-25T10:00:00.000Z\"}", Device.class);
    }

    private static final String POWER = "{\"name\":\"power\",\"type\":\"boolean\",\"writable\":true}";
    private static final String BRIGHT = "{\"name\":\"brightness\",\"type\":\"integer\",\"min\":1,\"max\":90,\"writable\":true}";
    private static final String BRIGHT_RO = "{\"name\":\"brightness\",\"type\":\"integer\",\"writable\":false}";

    private static Group group(String id, String name, String... ids) {
        Group g = new Group();
        g.id = id;
        g.name = name;
        g.deviceIds = List.of(ids);
        return g;
    }

    @Test
    @DisplayName("[FR-DEV-07] actions are offered only for capabilities a member can write")
    void actions() {
        List<Device> all = List.of(device("a", "A", POWER + "," + BRIGHT), device("b", "B", POWER + "," + BRIGHT_RO), device("c", "C", ""), device("z", "Z", POWER));
        GroupActions a = GroupActions.of(group("g", "G", "a", "b", "c"), all);
        assertThat(a.members).isEqualTo(3);
        assertThat(a.powerCount).isEqualTo(2);
        assertThat(a.brightnessCount).isEqualTo(1);
        assertThat(a.brightnessMin).isEqualTo(1);
        assertThat(a.brightnessMax).isEqualTo(90);
        GroupActions none = GroupActions.of(group("g", "G", "c"), all);
        assertThat(none.hasPower()).isFalse();
        assertThat(none.hasBrightness()).isFalse();
    }

    @Test
    @DisplayName("[FR-DEV-07] moving needs a confirmation only from another group")
    void moves() {
        Group kitchen = group("k", "Kitchen", "hall");
        Group living = group("l", "Living room", "x");
        List<Group> groups = List.of(kitchen, living);
        assertThat(GroupMoves.movingFrom("hall", "l", groups)).isSameAs(kitchen);
        assertThat(GroupMoves.movingFrom("hall", "k", groups)).isNull();
        assertThat(GroupMoves.movingFrom("free", "l", groups)).isNull();
        assertThat(GroupMoves.movingFrom("hall", null, groups)).as("No group").isNull();
        assertThat(GroupMoves.groupOf("x", groups)).isSameAs(living);
    }

    private static EventRecord moved(Map<String, Object> payload) {
        EventRecord e = new EventRecord();
        e.type = "device.moved";
        e.deviceId = "hall";
        e.payload = payload;
        return e;
    }

    @Test
    @DisplayName("[FR-LOG-04] device.moved reads with group names, and falls back to 'between groups'")
    void movedText() {
        java.util.function.Function<String, String> dev = id -> "hall".equals(id) ? "Hall light" : null;
        java.util.function.Function<String, String> grp = id -> Map.of("k", "Kitchen", "l", "Living room").get(id);
        assertThat(EventText.describe(moved(Map.of("fromGroupId", "k", "toGroupId", "l")), dev, grp))
                .isEqualTo("Hall light moved from Kitchen to Living room");
        assertThat(EventText.describe(moved(Map.of("toGroupId", "l")), dev, grp)).isEqualTo("Hall light moved into Living room");
        assertThat(EventText.describe(moved(Map.of("fromGroupId", "k")), dev, grp)).isEqualTo("Hall light moved out of Kitchen");
        assertThat(EventText.describe(moved(Map.of("fromGroupId", "gone", "toGroupId", "l")), dev, grp)).isEqualTo("Hall light moved between groups");
        assertThat(EventText.describe(moved(null), dev, grp)).isEqualTo("Hall light moved between groups");
        EventRecord unknownDevice = moved(Map.of("fromGroupId", "k", "toGroupId", "l"));
        unknownDevice.deviceId = "removed";
        assertThat(EventText.describe(unknownDevice, dev, grp)).isEqualTo("A device moved from Kitchen to Living room");
        EventRecord other = moved(null);
        other.type = "device.created";
        assertThat(EventText.describe(other, dev, grp)).isNull();
    }

    private static GroupCommandResponse response() {
        return Json.fromJson("{\"groupId\":\"g\",\"items\":["
                + item("a", "cmd_a", "pending") + "," + item("b", "cmd_b", "pending") + "," + item("c", "cmd_c", "pending") + ","
                + item("d", "cmd_d", "rejected") + ",{\"deviceId\":\"e\",\"outcome\":\"skipped\",\"reason\":\"read_only\"}]}", GroupCommandResponse.class);
    }

    private static String item(String dev, String cmd, String status) {
        String err = "rejected".equals(status) ? ",\"error\":{\"code\":\"DEVICE_OFFLINE\",\"message\":\"device offline\"}" : "";
        return "{\"deviceId\":\"" + dev + "\",\"outcome\":\"submitted\",\"command\":{\"id\":\"" + cmd + "\",\"deviceId\":\"" + dev
                + "\",\"request\":{\"type\":\"set\",\"capability\":\"power\",\"value\":true},\"status\":\"" + status + "\",\"createdAt\":\"2026-12-25T10:00:00.000Z\"" + err + "}}";
    }

    private static CommandRecord result(String id, String status, String message) {
        CommandRecord r = new CommandRecord();
        r.id = id;
        r.status = status;
        if (message != null) {
            r.error = new com.nexus.core.dto.ErrorBody();
            r.error.message = message;
        }
        return r;
    }

    @Test
    @DisplayName("[FR-DEV-07] each member follows its own command; the group is done only when all submitted members are final")
    void perMemberResults() {
        GroupRun run = GroupRun.start(response(), "power", id -> Map.of("a", "Lamp", "b", "Porch light", "d", "Desk").get(id));
        assertThat(run.submitted()).isEqualTo(4);
        assertThat(run.count(GroupRun.State.SKIPPED)).isEqualTo(1);
        assertThat(run.count(GroupRun.State.FAILED)).as("rejected at submit").isEqualTo(1);
        assertThat(run.isFinished()).isFalse();
        assertThat(run.members().get(2).name).as("unknown device falls back to its id").isEqualTo("c");

        assertThat(run.apply(result("cmd_a", "succeeded", null))).isTrue();
        assertThat(run.apply(result("cmd_a", "failed", "late"))).as("a final row never changes").isFalse();
        assertThat(run.apply(result("cmd_unknown", "succeeded", null))).isFalse();
        assertThat(run.apply(result("cmd_b", "timed_out", "device offline"))).isTrue();
        assertThat(run.isFinished()).isFalse();
        assertThat(run.pendingCommandIds()).containsExactly("cmd_c");
        assertThat(run.summary()).isEqualTo("1 of 4 done · 2 failed (Porch light: device offline, Desk: device offline) · 1 waiting · 1 skipped");

        assertThat(run.apply(result("cmd_c", "succeeded", null))).isTrue();
        assertThat(run.isFinished()).isTrue();
        assertThat(run.snapshot().summary()).isEqualTo(run.summary());
    }

    @Test
    @DisplayName("[FR-DEV-07] summary matches the design example")
    void summaryExample() {
        GroupRun run = GroupRun.start(response(), "power", id -> id.equals("b") ? "Porch light" : id);
        run.apply(result("cmd_a", "succeeded", null));
        run.apply(result("cmd_b", "failed", "device offline"));
        run.apply(result("cmd_c", "succeeded", null));
        assertThat(run.summary()).startsWith("2 of 4 done · 2 failed (Porch light: device offline");
    }
}
