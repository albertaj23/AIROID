package com.nexus.core.it;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.nexus.core.NexusApiException;
import com.nexus.core.NexusException;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.CreateDeviceRequest;
import com.nexus.core.dto.CreateGroupRequest;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.EventRecord;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.GroupCommandItem;
import com.nexus.core.dto.GroupCommandResponse;
import com.nexus.core.dto.GroupMembershipChange;
import com.nexus.core.dto.SetGroupMembersRequest;
import com.nexus.core.dto.SimulatorProfile;
import com.nexus.core.present.DeviceForms;
import com.nexus.core.present.GroupMoves;
import com.nexus.core.present.GroupRun;
import com.nexus.core.testing.Await;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** AND-005 against a real fresh hub (contract 1.3.0, ADR-0011): exclusive groups with moves, and a group command with per-member results. */
class GroupsIT {
    /** One sign-in for the class: the hub rate-limits logins, and the suite signs in a lot. */
    private static Hub.Session session;
    private final List<String> devices = new ArrayList<>();
    private final List<String> groups = new ArrayList<>();

    @BeforeAll
    static void signIn() throws NexusException {
        Hub.require();
        session = Hub.login();
    }

    @AfterAll
    static void signOut() {
        if (session != null) session.close();
    }

    @AfterEach
    void tearDown() {
        for (String id : devices) {
            try {
                session.api.deleteDevice(id);
            } catch (NexusException ignored) {
                // Already gone.
            }
        }
        for (String id : groups) {
            try {
                session.api.deleteGroup(id);
            } catch (NexusException ignored) {
                // Already gone.
            }
        }
    }

    private static String unique(String prefix) {
        return prefix + " " + UUID.randomUUID().toString().substring(0, 8);
    }

    private Device device(String profile, String name) throws NexusException {
        SimulatorProfile p = session.api.simulatorProfiles().items.stream()
                .filter(x -> profile.equals(x.profile)).findFirst().orElseThrow();
        CreateDeviceRequest body = DeviceForms.fromProfile(p, name);
        Device d = session.api.createDevice(body);
        devices.add(d.id);
        return d;
    }

    private Group group(String name, String... members) throws NexusException {
        CreateGroupRequest body = new CreateGroupRequest();
        body.name = name;
        Group g = session.api.createGroup(body);
        groups.add(g.id);
        if (members.length > 0) {
            SetGroupMembersRequest m = new SetGroupMembersRequest();
            m.deviceIds = List.of(members);
            g = session.api.setGroupMembers(g.id, m);
        }
        return g;
    }

    private Group find(String id) throws NexusException {
        return session.api.listGroups().stream().filter(g -> g.id.equals(id)).findFirst().orElseThrow();
    }

    @Test
    @DisplayName("[FR-DEV-07] moving a device between groups: exclusive membership, device.moved in the log, events groupId filter")
    void moveBetweenGroups() throws Exception {
        Device hall = device("light", unique("Hall light"));
        Device lamp = device("light", unique("Lamp"));
        Group kitchen = group(unique("Kitchen"), hall.id, lamp.id);
        Group living = group(unique("Living room"));
        assertThat(GroupMoves.movingFrom(hall.id, living.id, session.api.listGroups()).id)
                .as("the app would ask 'Move X from Kitchen to Living room?'").isEqualTo(kitchen.id);

        SetGroupMembersRequest move = new SetGroupMembersRequest();
        move.deviceIds = List.of(hall.id);
        session.api.setGroupMembers(living.id, move);

        assertThat(find(living.id).deviceIds).containsExactly(hall.id);
        assertThat(find(kitchen.id).deviceIds).as("the old group lost it").containsExactly(lamp.id);
        assertThat(session.api.getDevice(hall.id).groupIds).containsExactly(living.id);

        List<EventRecord> moved = session.api.listEvents(50, null, hall.id, "device.moved").items;
        assertThat(moved).isNotEmpty();
        EventRecord last = moved.get(0);
        assertThat(last.payload.get("fromGroupId")).isEqualTo(kitchen.id);
        assertThat(last.payload.get("toGroupId")).isEqualTo(living.id);
        com.nexus.core.present.ActivityWords.Context ctx = new com.nexus.core.present.ActivityWords.Context();
        ctx.deviceName = hall.name;
        ctx.rooms = java.util.Map.of(kitchen.id, kitchen.name, living.id, living.name);
        assertThat(last.actor.username).as("the hub names who moved it").isEqualTo(Hub.USER);
        // Activity words (contracts/fixtures/activity): "moved to", with the old room as the second line.
        assertThat(com.nexus.core.present.ActivityWords.describe(last, ctx).text)
                .isEqualTo(last.actor.username + " moved " + hall.name + " to " + living.name);

        List<EventRecord> inLiving = session.api.listEvents(50, null, null, null, living.id).items;
        assertThat(inLiving).extracting(e -> e.deviceId).contains(hall.id);
        assertThat(inLiving).extracting(e -> e.deviceId).doesNotContain(lamp.id);

        // Moving with PATCH /devices/:id (the Edit device screen) and back to "No group".
        com.nexus.core.dto.UpdateDeviceRequest toKitchen = new com.nexus.core.dto.UpdateDeviceRequest();
        toKitchen.groupIds = List.of(kitchen.id);
        session.api.updateDevice(hall.id, toKitchen);
        assertThat(find(kitchen.id).deviceIds).contains(hall.id);
        assertThat(find(living.id).deviceIds).isEmpty();
        com.nexus.core.dto.UpdateDeviceRequest none = new com.nexus.core.dto.UpdateDeviceRequest();
        none.groupIds = List.of();
        session.api.updateDevice(hall.id, none);
        assertThat(session.api.getDevice(hall.id).groupIds).isEmpty();
    }

    @Test
    @DisplayName("[FR-DEV-07][FR-CMD-01] group command: per-member results follow each member's command; skipped members have a reason; errors map")
    void groupCommand() throws Exception {
        Device a = device("light", unique("Desk light"));
        Device b = device("light", unique("Shelf light"));
        Device sensor = device("sensor", unique("Hall sensor"));
        Group g = group(unique("Study"), a.id, b.id, sensor.id);

        GroupCommandResponse r = session.api.executeGroupCommand(g.id, "power", true, null);
        assertThat(r.groupId).isEqualTo(g.id);
        assertThat(r.items).hasSize(3);
        GroupCommandItem skipped = r.items.stream().filter(i -> i.deviceId.equals(sensor.id)).findFirst().orElseThrow();
        assertThat(skipped.outcome).isEqualTo("skipped");
        assertThat(skipped.reason).isEqualTo("no_capability");

        GroupRun run = GroupRun.start(r, "power", id -> id.equals(a.id) ? a.name : id.equals(b.id) ? b.name : sensor.name);
        assertThat(run.submitted()).isEqualTo(2);
        Await.until("both members' commands reach a final status", Duration.ofSeconds(15), () -> {
            for (String id : run.pendingCommandIds()) {
                try {
                    run.apply(session.api.getCommand(id));
                } catch (NexusException e) {
                    return false;
                }
            }
            return run.isFinished();
        });
        assertThat(run.count(GroupRun.State.DONE)).isEqualTo(2);
        assertThat(run.summary()).isEqualTo("2 of 2 done · 1 skipped");
        for (GroupCommandItem item : r.items) {
            if (!item.isSubmitted()) continue;
            CommandRecord rec = session.api.getCommand(item.command.id);
            assertThat(rec.status).isEqualTo("succeeded");
        }
        assertThat(session.api.getDevice(a.id).state.reported.get("power")).isEqualTo(true);

        NexusApiException missing = catchThrowableOfType(NexusApiException.class,
                () -> session.api.executeGroupCommand("grp_01JF8Z3W5Q9V2K7M4N6P8RZZZZ", "power", true, null));
        assertThat(missing.status()).isEqualTo(404);
        // A value the members reject: the hub either refuses the whole request (400/422) or
        // accepts it and rejects each member's command (a final status, never "succeeded").
        try {
            GroupCommandResponse bad = session.api.executeGroupCommand(g.id, "brightness", "not-a-number", null);
            for (GroupCommandItem item : bad.items) {
                if (item.isSubmitted()) assertThat(item.command.status).isNotEqualTo("succeeded");
            }
        } catch (NexusApiException e) {
            assertThat(e.status()).isIn(400, 422);
        }

        String key = "it-key-" + UUID.randomUUID().toString().substring(0, 8);
        session.api.executeGroupCommand(g.id, "power", false, key);
        NexusApiException conflict = catchThrowableOfType(NexusApiException.class,
                () -> session.api.executeGroupCommand(g.id, "power", true, key));
        assertThat(conflict.status()).isEqualTo(409);
    }

    @Test
    @DisplayName("[FR-DEV-07] add moves a device between groups, remove ungroups it, and moved says what changed")
    void addAndRemove() throws Exception {
        Device hall = device("light", unique("Hall light"));
        Device lamp = device("light", unique("Lamp"));
        Group kitchen = group(unique("Kitchen"), hall.id, lamp.id);
        Group living = group(unique("Living room"));

        GroupMembershipChange added = session.api.addGroupMembers(living.id, List.of(hall.id));
        assertThat(added.group.deviceIds).containsExactly(hall.id);
        assertThat(added.moved).singleElement().satisfies(m -> {
            assertThat(m.deviceId).isEqualTo(hall.id);
            assertThat(m.fromGroupId).isEqualTo(kitchen.id);
            assertThat(m.toGroupId).isEqualTo(living.id);
        });
        assertThat(find(kitchen.id).deviceIds).containsExactly(lamp.id);

        session.store.replaceGroups(session.api.listGroups());
        assertThat(session.api.addGroupMembers(living.id, List.of(hall.id)).moved).as("already a member").isEmpty();

        GroupMembershipChange removed = session.api.removeGroupMember(living.id, hall.id);
        assertThat(removed.group.deviceIds).isEmpty();
        assertThat(removed.moved).singleElement().satisfies(m -> {
            assertThat(m.fromGroupId).isEqualTo(living.id);
            assertThat(m.toGroupId).isNull();
        });
        session.store.applyMembershipChange(removed);
        assertThat(session.store.snapshot().groups.get(living.id).deviceIds).isEmpty();
        assertThat(session.api.getDevice(hall.id).groupIds).isEmpty();

        NexusApiException notMember = catchThrowableOfType(NexusApiException.class,
                () -> session.api.removeGroupMember(living.id, hall.id));
        assertThat(notMember.status()).isEqualTo(404);
        NexusApiException unknown = catchThrowableOfType(NexusApiException.class,
                () -> session.api.addGroupMembers(living.id, List.of("dev_01JF8Z3W5Q9V2K7M4N6P8RZZZZ")));
        assertThat(unknown.status()).isEqualTo(400);
    }
}
