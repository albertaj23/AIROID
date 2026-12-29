package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.nexus.core.dto.Device;
import com.nexus.core.dto.DeviceListResponse;
import com.nexus.core.dto.DeviceState;
import com.nexus.core.dto.Group;
import com.nexus.core.testing.Fixtures;
import com.nexus.core.ws.Payloads;
import com.nexus.core.ws.ServerMessage;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class DeviceStoreTest {
    private static final String LIGHT = "dev_01JF8Z3W5Q9V2K7M4N6P8R0001";
    private static final String SENSOR = "dev_01JF8Z3W5Q9V2K7M4N6P8R0002";
    private static final String GROUP = "grp_01JF8Z3W5Q9V2K7M4N6P8R0001";

    private static List<Device> snapshotFixture() {
        return Fixtures.read("DeviceListResponse.with_state", DeviceListResponse.class).items;
    }

    private static DeviceState state(String id, long version, Object brightness) {
        DeviceState s = new DeviceState();
        s.deviceId = id;
        s.version = version;
        s.reported = new HashMap<>(Map.of("power", true, "brightness", brightness));
        s.desired = Map.of();
        s.updatedAt = "2026-12-23T10:15:31.123Z";
        return s;
    }

    private static DeviceStore seeded() {
        DeviceStore store = new DeviceStore();
        store.applySnapshot(snapshotFixture(), store.snapshotMarker());
        return store;
    }

    @Test
    @DisplayName("[FR-RT-04] a snapshot fills the store in registration order")
    void snapshotFills() {
        DeviceStore store = seeded();
        assertThat(store.snapshot().devices).extracting(d -> d.id).containsExactly(LIGHT, SENSOR);
        assertThat(store.snapshot().device(LIGHT).state.version).isEqualTo(7);
        assertThat(store.snapshot().device(SENSOR).status).isEqualTo("offline");
    }

    @Test
    @DisplayName("[FR-RT-05] a higher state version replaces state; equal or lower versions are ignored")
    void versionGuard() {
        DeviceStore store = seeded();
        ServerMessage msg = Fixtures.read("DeviceUpdatedMessage.brightness", ServerMessage.class);
        DeviceState v8 = msg.dataAs(Payloads.DeviceUpdated.class).state;
        assertThat(store.applyState(v8)).isTrue();
        assertThat(store.snapshot().device(LIGHT).state.reported).containsEntry("brightness", 80L);
        assertThat(store.applyState(v8)).as("duplicate").isFalse();
        assertThat(store.applyState(state(LIGHT, 8, 1L))).as("same version").isFalse();
        assertThat(store.applyState(state(LIGHT, 5, 2L))).as("stale").isFalse();
        assertThat(store.snapshot().device(LIGHT).state.version).isEqualTo(8);
        assertThat(store.snapshot().device(LIGHT).state.reported).containsEntry("brightness", 80L);
    }

    @Test
    @DisplayName("[FR-RT-05] device:status is versioned and does not hide newer reported state")
    void statusVersion() {
        DeviceStore store = seeded();
        ServerMessage msg = Fixtures.read("DeviceStatusMessage.offline", ServerMessage.class);
        Payloads.DeviceStatus st = msg.dataAs(Payloads.DeviceStatus.class); // sensor offline v4
        assertThat(store.applyStatus(st.deviceId, "online", 4)).isTrue();
        assertThat(store.applyStatus(st.deviceId, "offline", 3)).as("stale status").isFalse();
        assertThat(store.snapshot().device(SENSOR).status).isEqualTo("online");
        // Light: status at v9, then a state at v8 that arrived late still updates reported.
        assertThat(store.applyStatus(LIGHT, "offline", 9)).isTrue();
        assertThat(store.applyState(state(LIGHT, 8, 55L))).isTrue();
        Device light = store.snapshot().device(LIGHT);
        assertThat(light.status).isEqualTo("offline");
        assertThat(light.state.reported).containsEntry("brightness", 55L);
        // A snapshot taken before v9 cannot bring the status back.
        store.applySnapshot(snapshotFixture(), store.snapshotMarker());
        assertThat(store.snapshot().device(LIGHT).status).isEqualTo("offline");
    }

    @Test
    @DisplayName("[FR-RT-05] ADR-0004 clarification: status v4 before a v3 snapshot keeps both the v3 state and the v4 status")
    void statusBeforeSnapshotKeepsSnapshotState() {
        DeviceStore store = new DeviceStore();
        long marker = store.snapshotMarker(); // subscribed, snapshot requested
        assertThat(store.applyStatus(LIGHT, "offline", 8)).isFalse(); // device not visible yet: held, invisible
        List<Device> snap = snapshotFixture(); // light: state v7 (brightness 40), status online
        snap.get(0).state.version = 7;
        store.applySnapshot(snap, marker);
        Device light = store.snapshot().device(LIGHT);
        assertThat(light.state.version).as("snapshot state applied despite status v8").isEqualTo(7);
        assertThat(light.state.reported).containsEntry("brightness", 40L);
        assertThat(light.status).as("newer status kept over the snapshot's").isEqualTo("offline");

        // Same race on a known device: status v9 first, then a snapshot carrying state v8.
        assertThat(store.applyStatus(LIGHT, "online", 9)).isTrue();
        List<Device> snap2 = snapshotFixture();
        snap2.get(0).state.version = 8;
        snap2.get(0).state.reported = new HashMap<>(Map.of("power", true, "brightness", 88L));
        snap2.get(0).status = "offline";
        store.applySnapshot(snap2, store.snapshotMarker());
        light = store.snapshot().device(LIGHT);
        assertThat(light.state.version).isEqualTo(8);
        assertThat(light.state.reported).containsEntry("brightness", 88L);
        assertThat(light.status).isEqualTo("online");
    }

    @Test
    @DisplayName("[FR-RT-05] metadata is replaced only by a higher rev")
    void revGuard() {
        DeviceStore store = seeded();
        Device renamed = Fixtures.read("DeviceChangedMessage.renamed", ServerMessage.class).dataAs(Payloads.DeviceEnvelope.class).device;
        assertThat(store.applyDevice(renamed)).isTrue();
        assertThat(store.snapshot().device(LIGHT).name).isEqualTo("Reading Lamp");
        assertThat(store.snapshot().device(LIGHT).state.version).as("state kept").isEqualTo(7);
        store.applySnapshot(snapshotFixture(), store.snapshotMarker()); // rev 2
        assertThat(store.snapshot().device(LIGHT).name).isEqualTo("Reading Lamp");
        renamed.name = "Older";
        assertThat(store.applyDevice(renamed)).as("same rev").isFalse();
    }

    @Test
    @DisplayName("[FR-DEV-05] deleted removes the device; stale events and snapshots cannot resurrect it")
    void deletion() {
        DeviceStore store = seeded();
        long marker = store.snapshotMarker();
        assertThat(store.removeDevice(LIGHT)).isTrue();
        assertThat(store.snapshot().device(LIGHT)).isNull();
        assertThat(store.applyState(state(LIGHT, 99, 1L))).isFalse();
        store.applySnapshot(snapshotFixture(), marker); // in flight before the delete
        assertThat(store.snapshot().device(LIGHT)).isNull();
        assertThat(store.snapshot().devices).hasSize(1);
    }

    @Test
    @DisplayName("[FR-RT-04] a snapshot removes devices it lacks unless they appeared after the request")
    void snapshotRemovesMissing() {
        DeviceStore store = seeded();
        long marker = store.snapshotMarker();
        Device created = Fixtures.read("DeviceCreatedMessage.light", ServerMessage.class).dataAs(Payloads.DeviceEnvelope.class).device;
        created.id = "dev_01JF8Z3W5Q9V2K7M4N6P8R0009";
        store.applyDevice(created); // device:created after the snapshot was requested
        List<Device> onlyLight = new ArrayList<>(snapshotFixture().subList(0, 1));
        store.applySnapshot(onlyLight, marker);
        assertThat(store.snapshot().devices).extracting(d -> d.id).containsExactly(LIGHT, created.id);
    }

    @Test
    @DisplayName("[FR-DEV-07] group changes update the groups and every device's groupIds")
    void groups() {
        DeviceStore store = seeded();
        Payloads.GroupChanged changed = Fixtures.read("GroupChangedMessage.updated", ServerMessage.class).dataAs(Payloads.GroupChanged.class);
        changed.group.deviceIds = List.of(SENSOR);
        store.applyGroupChange(changed.groupId, changed.group, false);
        assertThat(store.snapshot().groups).containsKey(GROUP);
        assertThat(store.snapshot().device(SENSOR).groupIds).containsExactly(GROUP);
        assertThat(store.snapshot().device(LIGHT).groupIds).isEmpty();
        Payloads.GroupChanged deleted = Fixtures.read("GroupChangedMessage.deleted", ServerMessage.class).dataAs(Payloads.GroupChanged.class);
        store.applyGroupChange(deleted.groupId, deleted.group, deleted.deleted);
        assertThat(store.snapshot().groups).doesNotContainKey(deleted.groupId);
        assertThat(store.snapshot().device(SENSOR).groupIds).doesNotContain(deleted.groupId);
        store.removeDevice(SENSOR);
        store.applyGroupChange(changed.groupId, changed.group, false);
        store.removeDevice(SENSOR);
        assertThat(store.snapshot().groups.get(GROUP).deviceIds).doesNotContain(SENSOR);
    }

    @Test
    @DisplayName("[FR-RT-05] state that arrives before its device is kept and applied when the device appears")
    void orphanState() {
        DeviceStore store = new DeviceStore();
        store.applyState(state(LIGHT, 50, 9L));
        assertThat(store.snapshot().devices).isEmpty();
        store.applySnapshot(snapshotFixture(), 0); // marker 0: the orphan predates nothing
        assertThat(store.snapshot().device(LIGHT).state.version).isEqualTo(50);
    }

    @Test
    @DisplayName("[FR-RT-05] clear() drops everything (bootId change)")
    void clear() {
        DeviceStore store = seeded();
        store.applyState(state(LIGHT, 100, 1L));
        store.clear();
        assertThat(store.snapshot().devices).isEmpty();
        store.applySnapshot(snapshotFixture(), store.snapshotMarker());
        assertThat(store.snapshot().device(LIGHT).state.version).isEqualTo(7);
    }

    @Test
    @DisplayName("[FR-UI-06] listeners receive immutable snapshots with increasing revisions")
    void listeners() {
        DeviceStore store = new DeviceStore();
        List<DeviceStore.Snapshot> seen = new ArrayList<>();
        store.addListener(seen::add);
        assertThat(seen).hasSize(1);
        store.applySnapshot(snapshotFixture(), store.snapshotMarker());
        store.applyState(state(LIGHT, 8, 3L));
        store.applyState(state(LIGHT, 8, 3L)); // no change, no notification
        assertThat(seen).hasSize(3);
        assertThat(seen.get(2).revision).isGreaterThan(seen.get(1).revision);
        DeviceStore.Snapshot s = seen.get(2);
        assertThatThrownBy(() -> s.devices.add(new Device())).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> s.device(LIGHT).state.reported.put("x", 1)).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> s.device(LIGHT).groupIds.add("g")).isInstanceOf(UnsupportedOperationException.class);
        assertThat(seen.get(1).device(LIGHT).state.version).as("older snapshot unchanged").isEqualTo(7);
    }

    @Test
    @DisplayName("[FR-RT-05] concurrent writers never lose the highest version")
    void concurrent() throws Exception {
        DeviceStore store = seeded();
        ExecutorService pool = Executors.newFixedThreadPool(4);
        CountDownLatch go = new CountDownLatch(1);
        for (int t = 0; t < 4; t++) {
            int offset = t;
            pool.submit(() -> {
                go.await();
                for (long v = 8 + offset; v < 400; v += 4) store.applyState(state(LIGHT, v, v));
                return null;
            });
        }
        go.countDown();
        pool.shutdown();
        assertThat(pool.awaitTermination(10, TimeUnit.SECONDS)).isTrue();
        assertThat(store.snapshot().device(LIGHT).state.version).isEqualTo(399);
        assertThat(store.snapshot().device(LIGHT).state.reported).containsEntry("brightness", 399L);
    }

    /**
     * Property (EXECUTION_PLAN §7.2): for any shuffled, duplicated interleaving of state events,
     * status events and snapshots, every device ends at the highest version it was sent, with that
     * version's reported values.
     */
    @Test
    @DisplayName("[FR-RT-05] any shuffled/duplicated sequence of events and snapshots ends at the highest version")
    void randomizedInterleavings() {
        List<String> ids = List.of(LIGHT, SENSOR, "dev_01JF8Z3W5Q9V2K7M4N6P8R0003");
        for (long seed = 1; seed <= 300; seed++) {
            Random rnd = new Random(seed);
            List<Runnable> ops = new ArrayList<>();
            DeviceStore store = new DeviceStore();
            Map<String, Long> max = new HashMap<>();
            Map<String, Long> maxStatus = new HashMap<>();
            for (String id : ids) {
                int versions = 1 + rnd.nextInt(12);
                for (int i = 0; i < versions; i++) {
                    long v = 1 + rnd.nextInt(40);
                    max.merge(id, v, Math::max);
                    DeviceState s = state(id, v, v); // reported value encodes its version
                    int copies = 1 + rnd.nextInt(3); // duplicates
                    for (int c = 0; c < copies; c++) ops.add(() -> store.applyState(s));
                    if (rnd.nextInt(3) == 0) {
                        maxStatus.merge(id, v, Math::max);
                        ops.add(() -> store.applyStatus(id, v % 2 == 0 ? "online" : "offline", v));
                    }
                }
            }
            int snapshots = 1 + rnd.nextInt(4);
            for (int i = 0; i < snapshots; i++) {
                List<Device> items = new ArrayList<>();
                for (String id : ids) {
                    long v = 1 + rnd.nextInt(40);
                    max.merge(id, v, Math::max);
                    maxStatus.merge(id, v, Math::max);
                    Device d = snapshotFixture().get(0);
                    d.id = id;
                    d.rev = 1 + rnd.nextInt(5);
                    d.status = v % 2 == 0 ? "online" : "offline";
                    d.state = state(id, v, v);
                    items.add(d);
                }
                // Snapshots contain every device, so the marker never removes anything here.
                ops.add(() -> store.applySnapshot(items, store.snapshotMarker()));
            }
            Collections.shuffle(ops, rnd);
            ops.forEach(Runnable::run);
            for (String id : ids) {
                Device d = store.snapshot().device(id);
                assertThat(d).as("seed %d device %s", seed, id).isNotNull();
                assertThat(d.state.version).as("seed %d device %s", seed, id).isEqualTo(max.get(id));
                assertThat(d.state.reported.get("brightness")).as("seed %d reported", seed).isEqualTo(max.get(id));
                long sv = maxStatus.get(id); // status is versioned by status events and snapshots only
                assertThat(d.status).as("seed %d status of v%d", seed, sv).isEqualTo(sv % 2 == 0 ? "online" : "offline");
            }
        }
    }

    @Test
    @DisplayName("[FR-DEV-07] replaceGroups orders groups by name")
    void replaceGroups() {
        DeviceStore store = new DeviceStore();
        Group b = new Group();
        b.id = "grp_b";
        b.name = "beta";
        Group a = new Group();
        a.id = "grp_a";
        a.name = "Alpha";
        store.replaceGroups(List.of(b, a));
        assertThat(store.snapshot().groupList()).extracting(g -> g.name).containsExactly("Alpha", "beta");
    }

    @Test
    @DisplayName("[FR-DEV-07] a group that gains a device takes it from the group it was in (ADR-0011)")
    void groupsAreExclusive() {
        DeviceStore store = seeded();
        Group a = new Group();
        a.id = GROUP;
        a.name = "A";
        a.deviceIds = List.of(LIGHT);
        Group b = new Group();
        b.id = "grp_01JF8Z3W5Q9V2K7M4N6P8R0002";
        b.name = "B";
        b.deviceIds = List.of(SENSOR);
        store.applyGroupChange(a.id, a, false);
        store.applyGroupChange(b.id, b, false);
        b.deviceIds = List.of(SENSOR, LIGHT); // the light moves A -> B
        store.applyGroupChange(b.id, b, false);
        DeviceStore.Snapshot s = store.snapshot();
        assertThat(s.groups.get(a.id).deviceIds).isEmpty();
        assertThat(s.groups.get(b.id).deviceIds).containsExactlyInAnyOrder(LIGHT, SENSOR);
        assertThat(s.device(LIGHT).groupIds).containsExactly(b.id);
    }

    @org.junit.jupiter.api.Test
    @org.junit.jupiter.api.DisplayName("[FR-RT-05] a device a snapshot no longer lists ignores events, returns with a later snapshot; a deleted one never does")
    void hiddenVersusDeleted() {
        DeviceStore store = new DeviceStore();
        com.nexus.core.dto.Device d = Json.gson().fromJson(
                "{\"id\":\"dev_1\",\"name\":\"Lamp\",\"type\":\"light\",\"rev\":1}", com.nexus.core.dto.Device.class);
        store.applySnapshot(java.util.List.of(d), store.snapshotMarker());
        store.applySnapshot(java.util.List.of(), store.snapshotMarker());
        org.assertj.core.api.Assertions.assertThat(store.applyDevice(d)).isFalse();
        store.applySnapshot(java.util.List.of(d), store.snapshotMarker());
        org.assertj.core.api.Assertions.assertThat(store.snapshot().device("dev_1")).isNotNull();
        store.removeDevice("dev_1");
        store.applySnapshot(java.util.List.of(d), store.snapshotMarker());
        org.assertj.core.api.Assertions.assertThat(store.snapshot().device("dev_1")).isNull();
    }
}
