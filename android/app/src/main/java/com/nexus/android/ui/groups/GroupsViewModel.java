package com.nexus.android.ui.groups;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MediatorLiveData;
import androidx.lifecycle.Transformations;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.OneShot;
import com.nexus.android.ui.UiText;
import com.nexus.core.DeviceStore;
import com.nexus.core.IdempotencyKeys;
import com.nexus.core.NexusException;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.GroupCommandResponse;
import com.nexus.core.present.GroupActions;
import com.nexus.core.present.GroupMoves;
import com.nexus.core.present.GroupRun;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executor;
import java.util.function.Consumer;

/**
 * Groups: list, create, rename, delete, members (FR-DEV-07), and group actions (ADR-0011): one
 * group command per user action with a fresh idempotency key; every submitted member then follows
 * its own command to a final status through the same {@code command:result} path single commands
 * use, with {@link #pollPending()} as the fallback when a result was missed.
 */
public final class GroupsViewModel extends ViewModel {
    private interface Action {
        void run() throws NexusException;
    }

    private final NexusRepository repository;
    private final Executor io;
    private final LiveData<List<Group>> groups;
    private final MutableLiveData<OneShot<UiText>> error = new MutableLiveData<>();
    private final MediatorLiveData<Board> board = new MediatorLiveData<>();
    private final LiveData<List<GroupRow>> rows = Transformations.map(board, b -> b.groups);
    private final MutableLiveData<OneShot<MoveResult>> moveResults = new MutableLiveData<>();
    private final MembershipMoves moves;
    private final Object lock = new Object();
    /** The latest action per group id. */
    private final Map<String, GroupRun> runs = new HashMap<>();
    private final Set<String> sending = new HashSet<>();
    /** Results that arrived before their group response was processed (bounded). */
    private final Map<String, CommandRecord> early = new LinkedHashMap<String, CommandRecord>() {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, CommandRecord> eldest) {
            return size() > 256;
        }
    };
    private final Consumer<CommandRecord> resultListener = this::onCommandResult;

    public GroupsViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
        moves = new MembershipMoves(repository, io, this::publish, r -> Live.set(moveResults, new OneShot<>(r)));
        groups = Transformations.map(repository.store(), s -> s == null ? new ArrayList<>() : s.groupList());
        board.addSource(repository.store(), s -> publish());
        repository.addCommandResultListener(resultListener);
    }

    /** Groups sorted by name, each with its available actions and latest results. */
    public LiveData<List<GroupRow>> rows() {
        return rows;
    }

    private void publish() {
        DeviceStore.Snapshot s = repository.store().getValue();
        List<GroupRow> out = new ArrayList<>();
        List<Member> ungrouped = new ArrayList<>();
        boolean hasDevices = false;
        if (s != null) {
            List<Group> sorted = moves.overlay(s.groupList());
            sorted.sort((a, b) -> String.valueOf(a.name).compareToIgnoreCase(String.valueOf(b.name)));
            Set<String> grouped = new HashSet<>();
            synchronized (lock) {
                for (Group g : sorted) {
                    GroupRun run = runs.get(g.id);
                    grouped.addAll(g.deviceIds);
                    out.add(new GroupRow(g, GroupActions.of(g, s.devices), run == null ? null : run.snapshot(),
                            sending.contains(g.id), members(s, g.deviceIds), moves.isCreating(g.id)));
                }
            }
            List<String> rest = new ArrayList<>();
            for (Device d : s.devices) if (!grouped.contains(d.id)) rest.add(d.id);
            ungrouped = members(s, rest);
            hasDevices = !s.devices.isEmpty();
        }
        Live.set(board, new Board(out, ungrouped, hasDevices));
    }

    private static List<Member> members(DeviceStore.Snapshot s, List<String> ids) {
        List<Member> out = new ArrayList<>();
        for (String id : ids) {
            Device d = s.device(id);
            if (d != null) out.add(new Member(id, d.name));
        }
        out.sort((a, b) -> String.valueOf(a.name).compareToIgnoreCase(String.valueOf(b.name)));
        return out;
    }

    /** The group sections plus Ungrouped, with drag-and-drop moves applied optimistically. */
    public LiveData<Board> board() {
        return board;
    }

    /** A drop (or "Move to …"): into a group, or out with {@link DropTarget#UNGROUPED}. No confirmation (ADR-0012). */
    public void move(List<String> deviceIds, String target) {
        moves.move(deviceIds, target);
    }

    public void moveToNewGroup(String name, List<String> deviceIds) {
        if (!name.trim().isEmpty()) moves.moveToNewGroup(name.trim(), deviceIds);
    }

    public void undo(MoveResult result) {
        moves.undo(result);
    }

    public LiveData<OneShot<MoveResult>> moveResults() {
        return moveResults;
    }

    /** Sends one group action: {@code set capability = value} on every member that can write it. */
    public void runAction(String groupId, String capability, Object value) {
        String key = IdempotencyKeys.newKey(); // one fresh key per user action; core reuses it for automatic retries only
        synchronized (lock) {
            if (!sending.add(groupId)) return; // the previous submit is still in flight
        }
        publish();
        io.execute(() -> {
            try {
                GroupCommandResponse r = repository.sendGroupCommand(groupId, capability, value, key);
                GroupRun run = GroupRun.start(r, capability, this::deviceName);
                synchronized (lock) {
                    for (String id : run.pendingCommandIds()) {
                        CommandRecord seen = early.remove(id);
                        if (seen != null) run.apply(seen);
                    }
                    runs.put(groupId, run);
                }
            } catch (NexusException e) {
                Live.set(error, new OneShot<>(Errors.of(e)));
            } finally {
                synchronized (lock) {
                    sending.remove(groupId);
                }
                publish();
            }
        });
    }

    private String deviceName(String deviceId) {
        DeviceStore.Snapshot s = repository.store().getValue();
        Device d = s == null || deviceId == null ? null : s.device(deviceId);
        return d == null ? null : d.name;
    }

    private void onCommandResult(CommandRecord r) {
        if (r == null || r.id == null) return;
        boolean changed = false;
        synchronized (lock) {
            for (GroupRun run : runs.values()) changed |= run.apply(r);
            if (!changed) early.put(r.id, r);
        }
        if (changed) publish();
    }

    /** True while some member of some group action has no final result yet. */
    public boolean hasPending() {
        synchronized (lock) {
            for (GroupRun run : runs.values()) if (!run.isFinished()) return true;
            return false;
        }
    }

    /** Fallback for a missed {@code command:result}: asks the hub for each still-pending member's command. */
    public void pollPending() {
        List<String> ids = new ArrayList<>();
        synchronized (lock) {
            for (GroupRun run : runs.values()) ids.addAll(run.pendingCommandIds());
        }
        for (String id : ids) {
            io.execute(() -> {
                try {
                    onCommandResult(repository.command(id));
                } catch (NexusException ignored) {
                    // Offline or a transient error: the next poll or the realtime result catches up.
                }
            });
        }
    }

    /** The groups as the store has them now (for move checks). */
    public List<Group> currentGroups() {
        DeviceStore.Snapshot s = repository.store().getValue();
        return s == null ? new ArrayList<>() : s.groupList();
    }

    /** The group {@code deviceId} is in now, or null; for the move confirmation. */
    public Group groupOf(String deviceId) {
        DeviceStore.Snapshot s = repository.store().getValue();
        return s == null ? null : GroupMoves.groupOf(deviceId, s.groupList());
    }

    @Override
    protected void onCleared() {
        repository.removeCommandResultListener(resultListener);
    }

    public LiveData<List<Group>> groups() {
        return groups;
    }

    public LiveData<OneShot<UiText>> error() {
        return error;
    }

    /** Devices that can be members (current store contents). */
    public List<Device> devices() {
        DeviceStore.Snapshot s = repository.store().getValue();
        return s == null ? new ArrayList<>() : s.devices;
    }

    public void create(String name) {
        run(() -> repository.createGroup(name.trim()));
    }

    public void rename(String groupId, String name) {
        run(() -> repository.renameGroup(groupId, name.trim()));
    }

    public void delete(String groupId) {
        run(() -> repository.deleteGroup(groupId));
    }

    public void setMembers(String groupId, List<String> deviceIds) {
        run(() -> repository.setGroupMembers(groupId, deviceIds));
    }

    private void run(Action action) {
        io.execute(() -> {
            try {
                action.run();
            } catch (NexusException e) {
                Live.set(error, new OneShot<>(Errors.of(e)));
            }
        });
    }
}
