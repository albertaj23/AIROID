package com.nexus.android.ui.admin;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.R;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.OneShot;
import com.nexus.android.ui.UiText;
import com.nexus.core.DeviceStore;
import com.nexus.core.NexusException;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.NetworkMember;
import com.nexus.core.dto.User;
import com.nexus.core.dto.UserGroup;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executor;

/** Admin › User groups (ADR-0015): who is in each and which device groups they may use. */
public final class UserGroupsViewModel extends ViewModel {
    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<List<UserGroup>> groups = new MutableLiveData<>();
    private final MutableLiveData<List<User>> users = new MutableLiveData<>(new ArrayList<>());
    private final MutableLiveData<Boolean> busy = new MutableLiveData<>(false);
    private final MutableLiveData<UiText> error = new MutableLiveData<>();
    private final MutableLiveData<OneShot<UiText>> message = new MutableLiveData<>();

    public UserGroupsViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<List<UserGroup>> groups() {
        return groups;
    }

    /** The accounts that can be members. */
    public List<User> users() {
        return users.getValue();
    }

    /** The device groups that can be granted (an admin's store holds them all). */
    public List<Group> deviceGroups() {
        DeviceStore.Snapshot s = repository.store().getValue();
        return s == null ? new ArrayList<>() : s.groupList();
    }

    public LiveData<Boolean> busy() {
        return busy;
    }

    /** A load failure, shown on the screen (e.g. a member gets the hub's 403 message). */
    public LiveData<UiText> error() {
        return error;
    }

    public LiveData<OneShot<UiText>> message() {
        return message;
    }

    public void load() {
        String network = repository.selectedNetwork().getValue();
        run(() -> {
            reload();
            Live.set(users, members(network));
            return null;
        }, true);
    }

    /**
     * Who can be put in a user group: the network's members (its admin need not be the hub owner,
     * who alone may list accounts). Hubs without networks have only the account list.
     */
    private List<User> members(String network) throws NexusException {
        if (network == null) return new ArrayList<>(repository.userList().items);
        List<User> out = new ArrayList<>();
        for (NetworkMember m : repository.networkMembers(network)) {
            if (!"active".equals(m.status)) continue;
            User u = new User();
            u.id = m.userId;
            u.username = m.username;
            out.add(u);
        }
        return out;
    }

    public void create(String name, String description) {
        if (name.trim().isEmpty()) return;
        String text = description.trim().isEmpty() ? null : description.trim();
        run(() -> {
            repository.createUserGroup(name.trim(), text);
            reload();
            return UiText.res(R.string.user_groups_saved);
        }, false);
    }

    public void rename(UserGroup group, String name, String description) {
        if (name.trim().isEmpty()) return;
        run(() -> {
            repository.updateUserGroup(group.id, name.trim(), description.trim()); // "" clears it
            reload();
            return UiText.res(R.string.user_groups_saved);
        }, false);
    }

    public void delete(UserGroup group) {
        run(() -> {
            repository.deleteUserGroup(group.id);
            reload();
            return UiText.res(R.string.user_groups_deleted, group.name);
        }, false);
    }

    public void setMembers(UserGroup group, List<String> userIds) {
        run(() -> {
            repository.setUserGroupMembers(group.id, userIds);
            reload();
            return UiText.res(R.string.user_groups_saved);
        }, false);
    }

    public void setGrants(UserGroup group, List<String> deviceGroupIds) {
        run(() -> {
            repository.setUserGroupGrants(group.id, deviceGroupIds);
            reload();
            return UiText.res(R.string.user_groups_saved);
        }, false);
    }

    private void reload() throws NexusException {
        Live.set(groups, new ArrayList<>(repository.userGroups()));
    }

    private interface Action {
        UiText run() throws NexusException;
    }

    private void run(Action action, boolean showOnScreen) {
        busy.setValue(true);
        io.execute(() -> {
            try {
                UiText done = action.run();
                Live.set(error, null);
                if (done != null) Live.set(message, new OneShot<>(done));
            } catch (NexusException e) {
                if (showOnScreen) Live.set(error, Errors.of(e));
                else Live.set(message, new OneShot<>(Errors.of(e)));
            } finally {
                Live.set(busy, false);
            }
        });
    }
}
