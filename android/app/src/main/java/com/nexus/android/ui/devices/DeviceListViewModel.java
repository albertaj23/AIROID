package com.nexus.android.ui.devices;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MediatorLiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.Transformations;
import androidx.lifecycle.ViewModel;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.ConnectionBanner;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.OneShot;
import com.nexus.android.ui.UiText;
import com.nexus.core.DeviceStore;
import com.nexus.core.NexusException;
import com.nexus.core.dto.Group;
import com.nexus.core.present.DevicePresenter;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executor;

/** Device list by category with a group filter (FR-UI-03), live from the DeviceStore (FR-UI-06). */
public final class DeviceListViewModel extends ViewModel {
    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<String> groupFilter = new MutableLiveData<>(null);
    private final MediatorLiveData<List<DevicePresenter.Row>> rows = new MediatorLiveData<>();
    private final LiveData<List<Group>> groups;
    private final LiveData<ConnectionBanner> banner;
    private final MutableLiveData<Boolean> refreshing = new MutableLiveData<>(false);
    private final MutableLiveData<OneShot<UiText>> error = new MutableLiveData<>();
    private final MutableLiveData<OneShot<Boolean>> loggedOut = new MutableLiveData<>();

    public DeviceListViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
        rows.addSource(repository.store(), s -> recompute());
        rows.addSource(groupFilter, g -> recompute());
        groups = Transformations.map(repository.store(), s -> s == null ? new ArrayList<>() : s.groupList());
        banner = Transformations.map(repository.connection(), ConnectionBanner::of);
    }

    private void recompute() {
        DeviceStore.Snapshot s = repository.store().getValue();
        if (s == null) {
            rows.setValue(new ArrayList<>());
            return;
        }
        String g = groupFilter.getValue();
        if (g != null && !s.groups.containsKey(g)) g = null; // the group was deleted
        rows.setValue(DevicePresenter.rows(s.devices, s.groups, g));
    }

    public LiveData<List<DevicePresenter.Row>> rows() {
        return rows;
    }

    public LiveData<List<Group>> groups() {
        return groups;
    }

    public LiveData<String> groupFilter() {
        return groupFilter;
    }

    /** Null shows every device. */
    public void setGroupFilter(String groupId) {
        groupFilter.setValue(groupId);
    }

    public LiveData<ConnectionBanner> banner() {
        return banner;
    }

    public LiveData<Boolean> refreshing() {
        return refreshing;
    }

    public LiveData<OneShot<UiText>> error() {
        return error;
    }

    public LiveData<OneShot<Boolean>> loggedOut() {
        return loggedOut;
    }

    public void refresh() {
        refreshing.setValue(true);
        io.execute(() -> {
            try {
                repository.refresh();
            } catch (NexusException e) {
                Live.set(error, new OneShot<>(Errors.of(e)));
            } finally {
                Live.set(refreshing, false);
            }
        });
    }

    /** {@code GET /auth/me} once, so the screen knows the role (admin entries). Failures are ignored. */
    public void loadUser() {
        if (repository.user().getValue() != null) return;
        io.execute(() -> {
            try {
                repository.refreshMe();
            } catch (NexusException ignored) {
                // Offline or signed out: the banner and the 401 handling already say so.
            }
        });
    }

    public void logout() {
        io.execute(() -> {
            repository.logout();
            Live.set(loggedOut, new OneShot<>(true));
        });
    }
}
