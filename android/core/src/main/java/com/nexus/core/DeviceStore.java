package com.nexus.core;

import com.nexus.core.dto.Device;
import com.nexus.core.dto.DeviceState;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.GroupMembershipChange;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * The client-side device cache and the only place that merges server data (ADR-0004, FR-RT-05).
 * Thread-safe: every method synchronizes on the store.
 *
 * <p>Merge rules (identical to the web client):
 * <ul>
 *   <li>state ({@code reported}/{@code desired}) is replaced only by a higher {@code state.version};</li>
 *   <li>{@code status} is replaced only by a higher version (device:status carries the state version;
 *       a snapshot's status is versioned by its {@code state.version}). State and status are guarded
 *       separately so a status-only event never hides newer reported values;</li>
 *   <li>metadata (name, type, metadata, groups, capabilities) is replaced only by a higher {@code rev};</li>
 *   <li>a deleted device is removed and its id is remembered, so a stale event or an in-flight
 *       snapshot cannot bring it back;</li>
 *   <li>a snapshot merges each device with the same rules, and removes devices it does not contain
 *       unless they were first seen after the snapshot was requested ({@link #snapshotMarker()}).
 *       Such a device may only be hidden from this account (ADR-0015), so events cannot bring it
 *       back but a later snapshot listing it does.</li>
 * </ul>
 * State that arrives before its device's metadata is kept (invisible) and merged when the device
 * arrives. Listeners receive an immutable {@link Snapshot}; they are called while the store lock is
 * held, in mutation order, so they must not block (post to the UI thread instead).
 */
public final class DeviceStore {
    /** Receives a new immutable snapshot after every change. */
    public interface Listener {
        void onStoreChanged(Snapshot snapshot);
    }

    /** Immutable view of the store. Its DTOs are copies; do not mutate them. */
    public static final class Snapshot {
        /** Visible devices in registration order (ids are time-ordered ULIDs). */
        public final List<Device> devices;
        /** Groups by id, ordered by name. */
        public final Map<String, Group> groups;
        /** Increases with every change; lets consumers drop out-of-order deliveries. */
        public final long revision;

        Snapshot(List<Device> devices, Map<String, Group> groups, long revision) {
            this.devices = devices;
            this.groups = groups;
            this.revision = revision;
        }

        /** The device with this id, or null. */
        public Device device(String id) {
            for (Device d : devices) if (d.id.equals(id)) return d;
            return null;
        }

        public List<Group> groupList() {
            return new ArrayList<>(groups.values());
        }

        /**
         * This snapshot with only the chosen network's devices and groups. Items without a network
         * id (hubs before 2.2.0) are kept; with {@code networkId} null, nothing that has one is.
         */
        public Snapshot only(String networkId) {
            List<Device> mine = new ArrayList<>();
            for (Device d : devices) if (d.networkId == null || d.networkId.equals(networkId)) mine.add(d);
            Map<String, Group> g = new LinkedHashMap<>();
            for (Map.Entry<String, Group> e : groups.entrySet()) {
                String n = e.getValue().networkId;
                if (n == null || n.equals(networkId)) g.put(e.getKey(), e.getValue());
            }
            return new Snapshot(Collections.unmodifiableList(mine), Collections.unmodifiableMap(g), revision);
        }
    }

    private static final long NONE = -1;

    private static final class Entry {
        Device meta; // without state; null while only state/status has been seen
        long rev = NONE;
        DeviceState state;
        long stateVersion = NONE;
        String status;
        long statusVersion = NONE;
        long firstSeen;
    }

    private final Map<String, Entry> entries = new HashMap<>();
    private final Map<String, Group> groups = new HashMap<>();
    private final Set<String> deleted = new HashSet<>();
    /** Dropped because a snapshot no longer listed them; only a later snapshot revives them. */
    private final Set<String> absent = new HashSet<>();
    private final List<Listener> listeners = new CopyOnWriteArrayList<>();
    private long mutation;
    private long revision;
    private Snapshot cached;

    // ------------------------------------------------------------------ listeners

    /** Adds a listener and immediately delivers the current snapshot to it. */
    public synchronized void addListener(Listener l) {
        listeners.add(l);
        l.onStoreChanged(snapshot());
    }

    public void removeListener(Listener l) {
        listeners.remove(l);
    }

    public synchronized Snapshot snapshot() {
        if (cached == null) cached = buildSnapshot();
        return cached;
    }

    // ------------------------------------------------------------------ realtime events

    /** {@code device:updated}: keeps the state only if its version is higher. */
    public synchronized boolean applyState(DeviceState state) {
        if (state == null || state.deviceId == null) return false;
        if (isGone(state.deviceId)) return false;
        boolean changed = mergeState(entry(state.deviceId), state);
        return changed && changed(isVisible(state.deviceId));
    }

    /** {@code device:status}: keeps the status only if its version is higher. */
    public synchronized boolean applyStatus(String deviceId, String status, long version) {
        if (deviceId == null || status == null || isGone(deviceId)) return false;
        Entry e = entry(deviceId);
        if (version <= e.statusVersion) return false;
        e.status = status;
        e.statusVersion = version;
        return changed(isVisible(deviceId));
    }

    /** {@code device:created} / {@code device:changed} (and each snapshot item). */
    public synchronized boolean applyDevice(Device device) {
        boolean changed = mergeDevice(device);
        return changed && changed(true);
    }

    /** {@code device:deleted}: removes the device and ignores anything later sent for its id. */
    public synchronized boolean removeDevice(String deviceId) {
        if (deviceId == null) return false;
        deleted.add(deviceId);
        Entry e = entries.remove(deviceId);
        boolean visible = e != null && e.meta != null;
        boolean groupsChanged = dropFromGroups(deviceId);
        return changed(visible || groupsChanged);
    }

    /** {@code group:changed}: upserts or deletes the group and updates every device's groupIds. */
    public synchronized boolean applyGroupChange(String groupId, Group group, boolean isDeleted) {
        if (groupId == null) return false;
        if (isDeleted || group == null) {
            boolean had = groups.remove(groupId) != null;
            boolean devices = false;
            for (Entry e : entries.values()) devices |= setMembership(e, groupId, false);
            return changed(had || devices);
        }
        groups.put(groupId, copy(group));
        Set<String> members = group.deviceIds == null ? Set.of() : new HashSet<>(group.deviceIds);
        for (Map.Entry<String, Entry> me : entries.entrySet()) {
            setMembership(me.getValue(), groupId, members.contains(me.getKey()));
        }
        leaveOtherGroups(groupId, members);
        return changed(true);
    }

    /**
     * The answer of an add or remove call (ADR-0012), applied at once: the changed group as
     * {@link #applyGroupChange} does, so a device that moved in also leaves its old group.
     */
    public synchronized boolean applyMembershipChange(GroupMembershipChange change) {
        if (change == null || change.group == null) return false;
        return applyGroupChange(change.group.id, change.group, false);
    }

    /**
     * Groups are exclusive (ADR-0011): a device that joined {@code groupId} is in no other group, so
     * the group it moved out of loses it at once, without waiting for that group's own message.
     */
    private void leaveOtherGroups(String groupId, Set<String> members) {
        if (members.isEmpty()) return;
        for (Map.Entry<String, Group> me : groups.entrySet()) {
            Group other = me.getValue();
            if (groupId.equals(me.getKey()) || other.deviceIds == null) continue;
            List<String> kept = new ArrayList<>();
            for (String id : other.deviceIds) if (!members.contains(id)) kept.add(id);
            if (kept.size() == other.deviceIds.size()) continue;
            Group copy = copy(other);
            copy.deviceIds = Collections.unmodifiableList(kept);
            me.setValue(copy);
            for (Map.Entry<String, Entry> de : entries.entrySet()) {
                if (members.contains(de.getKey())) setMembership(de.getValue(), me.getKey(), false);
            }
        }
    }

    /** Replaces all groups (from {@code GET /groups} during a resync). Groups carry no version. */
    public synchronized void replaceGroups(Collection<Group> all) {
        groups.clear();
        if (all != null) for (Group g : all) if (g != null && g.id != null) groups.put(g.id, copy(g));
        changed(true);
    }

    // ------------------------------------------------------------------ snapshots

    /** Take before requesting a snapshot; pass to {@link #applySnapshot}. */
    public synchronized long snapshotMarker() {
        return mutation;
    }

    /**
     * Merges {@code GET /devices?include=state} with the version rules. Devices missing from the
     * snapshot are removed if they were known when {@code marker} was taken (created later means
     * the snapshot simply predates them).
     */
    public synchronized void applySnapshot(List<Device> devices, long marker) {
        Set<String> present = new HashSet<>();
        boolean changed = false;
        if (devices != null) {
            for (Device d : devices) {
                if (d == null || d.id == null) continue;
                present.add(d.id);
                absent.remove(d.id);
                changed |= mergeDevice(d);
            }
        }
        List<String> gone = new ArrayList<>();
        for (Map.Entry<String, Entry> me : entries.entrySet()) {
            if (!present.contains(me.getKey()) && me.getValue().firstSeen <= marker) gone.add(me.getKey());
        }
        for (String id : gone) {
            Entry e = entries.remove(id);
            absent.add(id);
            changed |= e.meta != null;
            changed |= dropFromGroups(id);
        }
        changed(changed);
    }

    /**
     * The account left (or was removed from) this network: its devices and groups go at once. Only
     * a later snapshot can bring them back, so a late event cannot.
     */
    public synchronized void removeNetwork(String networkId) {
        if (networkId == null) return;
        boolean changed = false;
        List<String> gone = new ArrayList<>();
        for (Map.Entry<String, Entry> me : entries.entrySet()) {
            Device meta = me.getValue().meta;
            if (meta != null && networkId.equals(meta.networkId)) gone.add(me.getKey());
        }
        for (String id : gone) {
            entries.remove(id);
            absent.add(id);
            changed = true;
        }
        changed |= groups.values().removeIf(g -> networkId.equals(g.networkId));
        changed(changed);
    }

    /** Delivers the current snapshot again (a listener's view of it changed). */
    public synchronized void republish() {
        Snapshot s = snapshot();
        for (Listener l : listeners) l.onStoreChanged(s);
    }

    /** Drops everything (the hub restarted with a new bootId, ADR-0004 step 3). */
    public synchronized void clear() {
        boolean had = !entries.isEmpty() || !groups.isEmpty();
        entries.clear();
        groups.clear();
        deleted.clear();
        absent.clear();
        changed(had);
    }

    // ------------------------------------------------------------------ internals

    private boolean isGone(String id) {
        return deleted.contains(id) || absent.contains(id);
    }

    private Entry entry(String id) {
        Entry e = entries.get(id);
        if (e == null) {
            e = new Entry();
            e.firstSeen = ++mutation;
            entries.put(id, e);
        }
        return e;
    }

    private boolean isVisible(String id) {
        Entry e = entries.get(id);
        return e != null && e.meta != null;
    }

    private boolean mergeState(Entry e, DeviceState s) {
        if (s.version <= e.stateVersion) return false;
        e.state = copy(s);
        e.stateVersion = s.version;
        return true;
    }

    private boolean mergeDevice(Device d) {
        if (d == null || d.id == null || isGone(d.id)) return false;
        Entry e = entry(d.id);
        boolean changed = false;
        if (e.meta == null || d.rev > e.rev) {
            e.meta = copyMeta(d);
            e.rev = d.rev;
            changed = true;
        }
        if (d.state != null) {
            DeviceState s = d.state;
            if (s.deviceId == null) {
                s = copy(s);
                s.deviceId = d.id;
            }
            changed |= mergeState(e, s);
            // A snapshot's status is as of its state version.
            if (d.status != null && s.version > e.statusVersion) {
                e.status = d.status;
                e.statusVersion = s.version;
                changed = true;
            }
        } else if (d.status != null && e.status == null) {
            // Unversioned status (metadata-only payload): only fills a gap, never overrides.
            e.status = d.status;
            changed = true;
        }
        return changed;
    }

    private boolean setMembership(Entry e, String groupId, boolean member) {
        if (e.meta == null) return false;
        List<String> ids = e.meta.groupIds == null ? List.of() : e.meta.groupIds;
        if (ids.contains(groupId) == member) return false;
        List<String> next = new ArrayList<>(ids);
        if (member) next.add(groupId);
        else next.remove(groupId);
        Collections.sort(next); // ADR-0007: groupIds sorted by id
        Device copy = copyMeta(e.meta);
        copy.groupIds = Collections.unmodifiableList(next);
        e.meta = copy;
        return true;
    }

    private boolean dropFromGroups(String deviceId) {
        boolean changed = false;
        for (Map.Entry<String, Group> me : groups.entrySet()) {
            Group g = me.getValue();
            if (g.deviceIds != null && g.deviceIds.contains(deviceId)) {
                Group copy = copy(g);
                List<String> ids = new ArrayList<>(g.deviceIds);
                ids.remove(deviceId);
                copy.deviceIds = Collections.unmodifiableList(ids);
                me.setValue(copy);
                changed = true;
            }
        }
        return changed;
    }

    private boolean changed(boolean notify) {
        if (!notify) return false;
        revision++;
        cached = null;
        if (!listeners.isEmpty()) {
            Snapshot s = snapshot();
            for (Listener l : listeners) l.onStoreChanged(s);
        }
        return true;
    }

    private Snapshot buildSnapshot() {
        TreeMap<String, Device> byId = new TreeMap<>();
        for (Map.Entry<String, Entry> me : entries.entrySet()) {
            Entry e = me.getValue();
            if (e.meta == null) continue;
            Device d = copyMeta(e.meta);
            if (e.status != null) d.status = e.status;
            d.state = e.state;
            byId.put(me.getKey(), d);
        }
        List<Group> sorted = new ArrayList<>(groups.values());
        sorted.sort((a, b) -> {
            int c = String.valueOf(a.name).compareToIgnoreCase(String.valueOf(b.name));
            return c != 0 ? c : a.id.compareTo(b.id);
        });
        Map<String, Group> g = new LinkedHashMap<>();
        for (Group x : sorted) g.put(x.id, x);
        return new Snapshot(
                Collections.unmodifiableList(new ArrayList<>(byId.values())),
                Collections.unmodifiableMap(g),
                revision);
    }

    private static Device copyMeta(Device d) {
        Device c = new Device();
        c.id = d.id;
        c.name = d.name;
        c.type = d.type;
        c.status = d.status;
        c.connection = d.connection;
        c.networkId = d.networkId;
        c.capabilities = d.capabilities == null ? List.of() : Collections.unmodifiableList(new ArrayList<>(d.capabilities));
        c.metadata = d.metadata == null ? Map.of() : Collections.unmodifiableMap(new LinkedHashMap<>(d.metadata));
        c.adapterConfig = d.adapterConfig == null ? Map.of() : Collections.unmodifiableMap(new LinkedHashMap<>(d.adapterConfig));
        c.groupIds = d.groupIds == null ? List.of() : Collections.unmodifiableList(new ArrayList<>(d.groupIds));
        c.rev = d.rev;
        c.createdAt = d.createdAt;
        c.updatedAt = d.updatedAt;
        return c;
    }

    private static DeviceState copy(DeviceState s) {
        DeviceState c = new DeviceState();
        c.deviceId = s.deviceId;
        c.version = s.version;
        c.reported = s.reported == null ? Map.of() : Collections.unmodifiableMap(new LinkedHashMap<>(s.reported));
        c.desired = s.desired == null ? Map.of() : Collections.unmodifiableMap(new LinkedHashMap<>(s.desired));
        c.updatedAt = s.updatedAt;
        return c;
    }

    private static Group copy(Group g) {
        Group c = new Group();
        c.id = g.id;
        c.name = g.name;
        c.description = g.description;
        c.networkId = g.networkId;
        c.deviceIds = g.deviceIds == null ? List.of() : Collections.unmodifiableList(new ArrayList<>(g.deviceIds));
        c.createdAt = g.createdAt;
        c.updatedAt = g.updatedAt;
        return c;
    }
}
