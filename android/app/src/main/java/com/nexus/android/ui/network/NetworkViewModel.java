package com.nexus.android.ui.network;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.OneShot;
import com.nexus.android.ui.UiText;
import com.nexus.core.NexusException;
import com.nexus.core.dto.IssuedJoinCode;
import com.nexus.core.dto.JoinCode;
import com.nexus.core.dto.MyNetwork;
import com.nexus.core.dto.NetworkMember;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executor;

/**
 * One network's settings (ADR-0016): for its admins members, requests, roles, name, approval, join
 * code and deletion; for everyone, leaving. The hub enforces every rule (the last admin, devices
 * left, the typed name); its message is shown.
 */
public final class NetworkViewModel extends ViewModel {
    /** What the screen shows; {@code members} is empty and {@code joinCode} null for non-admins. */
    public static final class State {
        public final MyNetwork network;
        public final List<NetworkMember> members;
        public final JoinCode joinCode;

        State(MyNetwork network, List<NetworkMember> members, JoinCode joinCode) {
            this.network = network;
            this.members = members;
            this.joinCode = joinCode;
        }
    }

    private interface Action {
        void run() throws NexusException;
    }

    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<State> state = new MutableLiveData<>();
    /** A code just made: in memory only, so it survives rotation and is gone with the process. */
    private final MutableLiveData<IssuedJoinCode> issued = new MutableLiveData<>();
    private final MutableLiveData<Boolean> busy = new MutableLiveData<>(false);
    private final MutableLiveData<OneShot<UiText>> message = new MutableLiveData<>();
    private final MutableLiveData<OneShot<Boolean>> closed = new MutableLiveData<>();
    private String networkId;
    private volatile boolean admin;

    public NetworkViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<State> state() {
        return state;
    }

    public LiveData<IssuedJoinCode> issued() {
        return issued;
    }

    public LiveData<Boolean> busy() {
        return busy;
    }

    public LiveData<OneShot<UiText>> message() {
        return message;
    }

    /** Fires after leaving or deleting the network. */
    public LiveData<OneShot<Boolean>> closed() {
        return closed;
    }

    public void load(String id, boolean administers) {
        networkId = id;
        admin = administers;
        if (!administers) issued.setValue(null);
        io.execute(() -> {
            try {
                reload();
            } catch (NexusException e) {
                Live.set(message, new OneShot<>(Errors.of(e)));
            }
        });
    }

    private void reload() throws NexusException {
        MyNetwork mine = null;
        for (MyNetwork n : repository.networks()) if (n.id.equals(networkId)) mine = n;
        if (mine == null) return; // left or removed: the screen closes with the access change
        boolean full = admin && "admin".equals(mine.role) && "active".equals(mine.status);
        List<NetworkMember> members = full ? repository.networkMembers(networkId) : new ArrayList<>();
        JoinCode code = full ? repository.joinCode(networkId) : null;
        Live.set(state, new State(mine, new ArrayList<>(members), code));
    }

    public void rename(String name) {
        if (name.trim().isEmpty()) return;
        act(() -> repository.renameNetwork(networkId, name.trim()));
    }

    public void setApproveJoins(boolean approve) {
        act(() -> repository.setApproveJoins(networkId, approve));
    }

    public void makeCode() {
        act(() -> Live.set(issued, repository.makeJoinCode(networkId)));
    }

    public void revokeCode() {
        act(() -> {
            repository.revokeJoinCode(networkId);
            Live.set(issued, null);
        });
    }

    public void approve(String userId) {
        act(() -> repository.approveMember(networkId, userId));
    }

    public void setRole(String userId, String role) {
        act(() -> repository.setMemberRole(networkId, userId, role));
    }

    /** Removes a member or turns down a request; the hub cancels the code, so a shown one goes too. */
    public void remove(String userId) {
        act(() -> {
            repository.removeMember(networkId, userId);
            Live.set(issued, null);
        });
    }

    public void leave() {
        close(() -> repository.leaveNetwork(networkId));
    }

    public void delete(String typedName) {
        close(() -> repository.deleteNetwork(networkId, typedName.trim()));
    }

    private void act(Action action) {
        run(action, true);
    }

    private void close(Action action) {
        run(() -> {
            action.run();
            Live.set(closed, new OneShot<>(true));
        }, false);
    }

    /** One change at a time; a second tap while it runs does nothing. */
    private void run(Action action, boolean reloadAfter) {
        if (Boolean.TRUE.equals(busy.getValue())) return;
        busy.setValue(true);
        io.execute(() -> {
            try {
                action.run();
            } catch (NexusException e) {
                Live.set(message, new OneShot<>(Errors.of(e)));
            }
            try {
                if (reloadAfter) reload(); // also puts a refused switch back
            } catch (NexusException e) {
                Live.set(message, new OneShot<>(Errors.of(e)));
            } finally {
                Live.set(busy, false);
            }
        });
    }
}
