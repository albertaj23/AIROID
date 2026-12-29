package com.nexus.android.ui.detail;

import com.nexus.core.dto.ServerUdpInfo;
import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.Transformations;
import androidx.lifecycle.ViewModel;
import com.nexus.android.R;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.OneShot;
import com.nexus.android.ui.UiText;
import com.nexus.core.DeviceStore;
import com.nexus.core.NexusException;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.CommandRequest;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.UpdateDeviceRequest;
import com.nexus.core.present.DeviceForms;
import com.nexus.core.present.GroupMoves;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import java.util.function.Consumer;

/**
 * One device: live state from the DeviceStore, commands (FR-UI-05), edit/remove (FR-DEV-04/05)
 * and the simulator online toggle (FR-SIM-05). Command outcomes come from the server: a failed
 * record or an error response shows its {@code error.message}; a 202 waits for command:result.
 */
public final class DeviceDetailViewModel extends ViewModel {
    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<String> deviceId = new MutableLiveData<>();
    private final LiveData<Device> device;
    private final MutableLiveData<Set<String>> sending = new MutableLiveData<>(Collections.emptySet());
    private final MutableLiveData<UiText> commandError = new MutableLiveData<>();
    private final MutableLiveData<OneShot<UiText>> message = new MutableLiveData<>();
    private final MutableLiveData<OneShot<Boolean>> removed = new MutableLiveData<>();
    private final MutableLiveData<ServerUdpInfo> udpInfo = new MutableLiveData<>();
    private boolean udpRequested;
    /** Commands answered with 202: command id → capability. */
    private final Map<String, String> awaiting = new ConcurrentHashMap<>();
    private final Consumer<CommandRecord> resultListener = this::onCommandResult;

    public DeviceDetailViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
        device = Transformations.switchMap(deviceId, id ->
                Transformations.map(repository.store(), s -> s == null ? null : s.device(id)));
        repository.addCommandResultListener(resultListener);
    }

    public void init(String id) {
        if (id != null && !id.equals(deviceId.getValue())) deviceId.setValue(id);
    }

    public LiveData<Device> device() {
        return device;
    }

    /** Capabilities with a command in flight on this screen. */
    public LiveData<Set<String>> sending() {
        return sending;
    }

    /** The last command failure (server error.message); cleared by the next success. */
    public LiveData<UiText> commandError() {
        return commandError;
    }

    public LiveData<OneShot<UiText>> message() {
        return message;
    }

    public LiveData<OneShot<Boolean>> removed() {
        return removed;
    }

    public void send(String capability, Object value) {
        execute(capability, CommandRequest.set(capability, value));
    }

    public void toggle(String capability) {
        execute(capability, CommandRequest.toggle(capability));
    }

    private void execute(String capability, CommandRequest request) {
        String id = deviceId.getValue();
        if (id == null) return;
        markSending(capability, true);
        io.execute(() -> {
            try {
                CommandRecord r = repository.sendCommand(id, request);
                if (r != null && "pending".equals(r.status) && r.id != null) awaiting.put(r.id, capability);
                else report(r);
            } catch (NexusException e) {
                Live.set(commandError, Errors.of(e));
            } finally {
                markSending(capability, false);
            }
        });
    }

    private void onCommandResult(CommandRecord r) {
        if (r != null && r.id != null && awaiting.remove(r.id) != null) report(r);
    }

    private void report(CommandRecord r) {
        if (r == null || "succeeded".equals(r.status)) {
            Live.set(commandError, null);
        } else if (r.error != null && r.error.message != null) {
            Live.set(commandError, UiText.raw(r.error.message));
        } else {
            Live.set(commandError, UiText.res(R.string.detail_command_status, r.status));
        }
    }

    /** Source of truth for {@link #sending()} (LiveData.getValue lags a pending postValue). */
    private final Set<String> inFlight = new HashSet<>();

    private synchronized void markSending(String capability, boolean on) {
        if (on) inFlight.add(capability);
        else inFlight.remove(capability);
        Live.set(sending, Collections.unmodifiableSet(new HashSet<>(inFlight)));
    }

    /** Saves the edit form; metadata is one key=value per line. */
    public void update(String name, String type, String metadataText) {
        update(name, type, metadataText, null);
    }

    /** As {@link #update(String, String, String)}; {@code choice} is the single group choice (null = unchanged). */
    public void update(String name, String type, String metadataText, DeviceForms.GroupChoice choice) {
        Device d = device.getValue();
        if (d == null) return;
        Map<String, Object> metadata;
        try {
            metadata = DeviceForms.parseMetadata(metadataText);
        } catch (IllegalArgumentException e) {
            message.setValue(new OneShot<>(UiText.raw(e.getMessage())));
            return;
        }
        UpdateDeviceRequest body = DeviceForms.update(
                d.name, d.type, d.metadata, currentGroupId(d), name, type, metadata, choice);
        if (body == null) return;
        io.execute(() -> {
            try {
                repository.updateDevice(d.id, body);
                Live.set(message, new OneShot<>(UiText.res(R.string.detail_saved)));
            } catch (NexusException e) {
                Live.set(message, new OneShot<>(Errors.of(e)));
            }
        });
    }

    /** The group the device is in now (groups are exclusive), or null. */
    public String currentGroupId(Device d) {
        DeviceStore.Snapshot s = repository.store().getValue();
        Group g = s == null ? null : GroupMoves.groupOf(d.id, s.groupList());
        if (g != null) return g.id;
        return d.groupIds == null || d.groupIds.isEmpty() ? null : d.groupIds.get(0);
    }

    /** All groups, for the picker. */
    public List<Group> groups() {
        DeviceStore.Snapshot s = repository.store().getValue();
        return s == null ? new ArrayList<>() : s.groupList();
    }

    public void remove() {
        String id = deviceId.getValue();
        if (id == null) return;
        io.execute(() -> {
            try {
                repository.deleteDevice(id);
                Live.set(removed, new OneShot<>(true));
            } catch (NexusException e) {
                Live.set(message, new OneShot<>(Errors.of(e)));
            }
        });
    }

    public void setSimulatorOnline(boolean online) {
        String id = deviceId.getValue();
        if (id == null) return;
        io.execute(() -> {
            try {
                repository.setSimulatorOnline(id, online);
            } catch (NexusException e) {
                Live.set(message, new OneShot<>(Errors.of(e)));
            }
        });
    }

    /** Where real devices reach the hub (admin); null until loaded. */
    public LiveData<ServerUdpInfo> udpInfo() {
        return udpInfo;
    }

    public void loadUdpInfo() {
        if (udpRequested) return;
        udpRequested = true;
        io.execute(() -> {
            try {
                Live.set(udpInfo, repository.udpInfo());
            } catch (NexusException ignored) {
                udpRequested = false; // the details stay without the address; asked again on the next change
            }
        });
    }

    public void revokeKey() {
        String id = deviceId.getValue();
        if (id == null) return;
        io.execute(() -> {
            try {
                repository.revokeUdpKey(id);
                Live.set(message, new OneShot<>(UiText.res(R.string.udp_revoked)));
            } catch (NexusException e) {
                Live.set(message, new OneShot<>(Errors.of(e)));
            }
        });
    }

    @Override
    protected void onCleared() {
        repository.removeCommandResultListener(resultListener);
    }
}
