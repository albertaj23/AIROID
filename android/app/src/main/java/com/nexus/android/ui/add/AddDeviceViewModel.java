package com.nexus.android.ui.add;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.OneShot;
import com.nexus.android.ui.UiText;
import com.nexus.core.DeviceStore;
import com.nexus.core.NexusException;
import com.nexus.core.dto.CreateDeviceRequest;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.SimulatorProfile;
import com.nexus.core.present.DeviceForms;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executor;

/** Adds a simulated device from a server-provided profile (FR-SIM-01/02, ADR-0007 §6). */
public final class AddDeviceViewModel extends ViewModel {
    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<List<SimulatorProfile>> profiles = new MutableLiveData<>();
    private final MutableLiveData<Boolean> busy = new MutableLiveData<>(false);
    private final MutableLiveData<UiText> error = new MutableLiveData<>();
    private final MutableLiveData<OneShot<String>> created = new MutableLiveData<>();

    public AddDeviceViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<List<SimulatorProfile>> profiles() {
        return profiles;
    }

    public LiveData<Boolean> busy() {
        return busy;
    }

    public LiveData<UiText> error() {
        return error;
    }

    /** The new device id, once. */
    public LiveData<OneShot<String>> created() {
        return created;
    }

    public void loadProfiles() {
        if (profiles.getValue() != null) return;
        busy.setValue(true);
        io.execute(() -> {
            try {
                Live.set(profiles, repository.simulatorProfiles());
            } catch (NexusException e) {
                Live.set(error, Errors.of(e));
            } finally {
                Live.set(busy, false);
            }
        });
    }

    public void create(SimulatorProfile profile, String name) {
        create(profile, name, null);
    }

    /** The groups to choose from (a new device is ungrouped, so picking one never moves anything). */
    public List<Group> groups() {
        DeviceStore.Snapshot s = repository.store().getValue();
        return s == null ? new ArrayList<>() : s.groupList();
    }

    /** @param groupId the single group choice, or null for "No group" */
    public void create(SimulatorProfile profile, String name, String groupId) {
        if (profile == null) return;
        busy.setValue(true);
        error.setValue(null);
        io.execute(() -> {
            try {
                CreateDeviceRequest request = DeviceForms.fromProfile(profile, name);
                if (groupId != null) request.groupIds = new ArrayList<>(List.of(groupId));
                Device d = repository.createDevice(request);
                Live.set(created, new OneShot<>(d.id));
            } catch (NexusException e) {
                Live.set(error, Errors.of(e));
            } finally {
                Live.set(busy, false);
            }
        });
    }
}
