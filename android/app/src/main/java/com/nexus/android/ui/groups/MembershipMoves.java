package com.nexus.android.ui.groups;

import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.Errors;
import com.nexus.core.DeviceStore;
import com.nexus.core.NexusException;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.Group;
import com.nexus.core.present.GroupMoves;
import com.nexus.core.present.MembershipMove;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.Executor;
import java.util.function.Consumer;

/**
 * Optimistic group moves (ADR-0012). A move shows at once as an overlay on the store's data; the
 * calls run one after another; when a call ends its overlay is dropped, so the store (which the
 * repository has already updated on success) shows the truth: on failure that is the rollback.
 */
final class MembershipMoves {
    private static final class Pending {
        final String target;
        final long token;

        Pending(String target, long token) {
            this.target = target;
            this.token = token;
        }
    }

    private interface Call {
        List<MembershipMove> run() throws NexusException;
    }

    private final NexusRepository repository;
    private final Executor io;
    private final Runnable changed;
    private final Consumer<MoveResult> results;
    private final Object lock = new Object();
    private final Map<String, Pending> pending = new HashMap<>();
    /** Groups being created: temporary key to name. */
    private final Map<String, String> creating = new LinkedHashMap<>();
    private final Deque<Runnable> queue = new ArrayDeque<>();
    private boolean draining;
    private long tokens;

    MembershipMoves(NexusRepository repository, Executor io, Runnable changed, Consumer<MoveResult> results) {
        this.repository = repository;
        this.io = io;
        this.changed = changed;
        this.results = results;
    }

    // ------------------------------------------------------------------ what to show

    /** The groups as they should be shown: the store's members with the pending moves applied, then groups being created. */
    List<Group> overlay(List<Group> groups) {
        synchronized (lock) {
            List<Group> out = new ArrayList<>();
            for (Group g : groups) out.add(withPending(g.id, g.name, g.description, g.deviceIds));
            for (Map.Entry<String, String> e : creating.entrySet()) out.add(withPending(e.getKey(), e.getValue(), null, null));
            return out;
        }
    }

    boolean isCreating(String groupId) {
        synchronized (lock) {
            return creating.containsKey(groupId);
        }
    }

    private Group withPending(String id, String name, String description, List<String> members) {
        List<String> ids = new ArrayList<>();
        if (members != null) {
            for (String d : members) {
                Pending p = pending.get(d);
                if (p == null || p.target.equals(id)) ids.add(d);
            }
        }
        for (Map.Entry<String, Pending> e : pending.entrySet()) {
            if (e.getValue().target.equals(id) && !ids.contains(e.getKey())) ids.add(e.getKey());
        }
        Group g = new Group();
        g.id = id;
        g.name = name;
        g.description = description;
        g.deviceIds = ids;
        return g;
    }

    /** Where a device is shown now: a group id (or creation key), or {@link DropTarget#UNGROUPED}. */
    private String positionOf(String deviceId) {
        synchronized (lock) {
            Pending p = pending.get(deviceId);
            if (p != null) return p.target;
        }
        Group g = GroupMoves.groupOf(deviceId, groups());
        return g == null ? DropTarget.UNGROUPED : g.id;
    }

    // ------------------------------------------------------------------ actions

    /** Moves devices to a group or to {@link DropTarget#UNGROUPED}; devices already there are left alone. */
    void move(List<String> deviceIds, String target) {
        boolean toNone = DropTarget.UNGROUPED.equals(target);
        if (!toNone && group(target) == null) return; // deleted, or still being created
        Map<String, String> from = sources(deviceIds, target);
        if (from.isEmpty()) return;
        List<String> ids = new ArrayList<>(from.keySet());
        start(from, target, nameOf(target), MoveResult.Kind.MOVED, () -> {
            if (!toNone) return repository.addGroupMembers(target, ids);
            List<MembershipMove> out = new ArrayList<>();
            for (Map.Entry<String, String> e : from.entrySet()) out.addAll(repository.removeGroupMember(e.getValue(), e.getKey()));
            return out;
        });
    }

    /** Creates a group holding these devices. */
    void moveToNewGroup(String name, List<String> deviceIds) {
        String key;
        synchronized (lock) {
            key = DropTarget.NEW_GROUP + ":" + (++tokens);
        }
        Map<String, String> from = sources(deviceIds, key);
        if (from.isEmpty()) return;
        List<String> ids = new ArrayList<>(from.keySet());
        synchronized (lock) {
            creating.put(key, name);
        }
        start(from, key, name, MoveResult.Kind.MOVED, () -> {
            try {
                Group g = repository.createGroup(name, ids);
                List<MembershipMove> out = new ArrayList<>();
                for (Map.Entry<String, String> e : from.entrySet()) {
                    out.add(new MembershipMove(e.getKey(), DropTarget.UNGROUPED.equals(e.getValue()) ? null : e.getValue(), g.id));
                }
                return out;
            } finally {
                synchronized (lock) {
                    creating.remove(key);
                }
            }
        });
    }

    /** Moves everything back where it came from. */
    void undo(MoveResult result) {
        if (result.moves.isEmpty()) return;
        Map<String, String> from = new LinkedHashMap<>();
        Map<String, List<String>> back = new LinkedHashMap<>(); // old group -> devices
        List<MembershipMove> toNone = new ArrayList<>();
        Map<String, String> targets = new LinkedHashMap<>();
        for (MembershipMove m : result.moves) {
            String old = m.fromGroupId == null ? DropTarget.UNGROUPED : m.fromGroupId;
            from.put(m.deviceId, positionOf(m.deviceId));
            targets.put(m.deviceId, old);
            if (m.fromGroupId != null) back.computeIfAbsent(old, k -> new ArrayList<>()).add(m.deviceId);
            else if (m.toGroupId != null) toNone.add(m);
        }
        String firstOld = targets.values().iterator().next();
        start(from, targets, nameOf(firstOld), MoveResult.Kind.UNDONE, () -> {
            List<MembershipMove> out = new ArrayList<>();
            for (Map.Entry<String, List<String>> e : back.entrySet()) out.addAll(repository.addGroupMembers(e.getKey(), e.getValue()));
            for (MembershipMove m : toNone) out.addAll(repository.removeGroupMember(m.toGroupId, m.deviceId));
            return out;
        });
    }

    /** Device to the place it is in now, for those not already at {@code target}. */
    private Map<String, String> sources(List<String> deviceIds, String target) {
        Map<String, String> from = new LinkedHashMap<>();
        for (String id : deviceIds) {
            String at = positionOf(id);
            if (device(id) != null && !Objects.equals(at, target) && !at.startsWith(DropTarget.NEW_GROUP)) from.put(id, at);
        }
        return from;
    }

    private void start(Map<String, String> from, String target, String toName, MoveResult.Kind kind, Call call) {
        start(from, Collections.nCopies(from.size(), target), toName, kind, call);
    }

    private void start(Map<String, String> from, Map<String, String> targets, String toName, MoveResult.Kind kind, Call call) {
        List<String> ordered = new ArrayList<>();
        for (String id : from.keySet()) ordered.add(targets.get(id));
        start(from, ordered, toName, kind, call);
    }

    /** {@code targets} is in the iteration order of {@code from}. */
    private void start(Map<String, String> from, List<String> targets, String toName, MoveResult.Kind kind, Call call) {
        int count = from.size();
        Device first = device(from.keySet().iterator().next());
        String deviceName = count == 1 && first != null ? first.name : null;
        String fromName = nameOf(from.values().iterator().next());
        Map<String, Long> mine = new HashMap<>();
        synchronized (lock) {
            int i = 0;
            for (String id : from.keySet()) {
                long token = ++tokens;
                mine.put(id, token);
                pending.put(id, new Pending(targets.get(i++), token));
            }
        }
        changed.run();
        submit(() -> {
            MoveResult result;
            try {
                List<MembershipMove> moves = call.run();
                result = moves.isEmpty() ? null : new MoveResult(kind, moves, count, deviceName, toName, fromName, null);
            } catch (NexusException e) {
                result = new MoveResult(MoveResult.Kind.FAILED, List.of(), count, deviceName, toName, fromName, Errors.of(e));
            }
            synchronized (lock) {
                // A later move of the same device keeps its own overlay.
                for (Map.Entry<String, Long> e : mine.entrySet()) {
                    Pending p = pending.get(e.getKey());
                    if (p != null && p.token == e.getValue()) pending.remove(e.getKey());
                }
            }
            changed.run();
            if (result != null) results.accept(result);
        });
    }

    private void submit(Runnable job) {
        synchronized (lock) {
            queue.add(job);
            if (draining) return;
            draining = true;
        }
        io.execute(() -> {
            while (true) {
                Runnable next;
                synchronized (lock) {
                    next = queue.poll();
                    if (next == null) {
                        draining = false;
                        return;
                    }
                }
                next.run();
            }
        });
    }

    // ------------------------------------------------------------------ store lookups

    private List<Group> groups() {
        DeviceStore.Snapshot s = repository.store().getValue();
        return s == null ? new ArrayList<>() : s.groupList();
    }

    private Group group(String id) {
        DeviceStore.Snapshot s = repository.store().getValue();
        return s == null ? null : s.groups.get(id);
    }

    private Device device(String id) {
        DeviceStore.Snapshot s = repository.store().getValue();
        return s == null ? null : s.device(id);
    }

    /** A group's name; null for Ungrouped. */
    private String nameOf(String position) {
        Group g = group(position);
        return g == null ? null : g.name;
    }
}
