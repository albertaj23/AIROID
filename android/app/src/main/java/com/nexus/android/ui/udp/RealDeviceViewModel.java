package com.nexus.android.ui.udp;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.R;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.UiText;
import com.nexus.core.NexusException;
import com.nexus.core.dto.ServerUdpInfo;
import com.nexus.core.dto.UdpDeviceCredentials;
import java.util.concurrent.Executor;

/**
 * Provisioning a real device or rotating its key (ADR-0013). The credentials live only in this
 * ViewModel, so they survive a rotation of the screen and are gone when it closes; they are never
 * saved or logged.
 */
public final class RealDeviceViewModel extends ViewModel {
    /** What the hub can offer; {@code direct} and {@code relay} say which choices work. */
    public static final class Options {
        public final boolean direct;
        public final boolean relay;
        /** The relay has not confirmed the hub yet. */
        public final boolean registering;

        Options(ServerUdpInfo udp) {
            direct = udp != null && udp.direct != null;
            relay = udp != null && udp.relay != null;
            registering = relay && "registering".equals(udp.relayStatus);
        }
    }

    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<Options> options = new MutableLiveData<>();
    private final MutableLiveData<Boolean> busy = new MutableLiveData<>(false);
    private final MutableLiveData<UiText> error = new MutableLiveData<>();
    private final MutableLiveData<UdpDeviceCredentials> credentials = new MutableLiveData<>();
    private boolean rotateRequested;

    public RealDeviceViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<Options> options() {
        return options;
    }

    public LiveData<Boolean> busy() {
        return busy;
    }

    public LiveData<UiText> error() {
        return error;
    }

    public LiveData<UdpDeviceCredentials> credentials() {
        return credentials;
    }

    public void load() {
        if (options.getValue() != null) return;
        run(() -> Live.set(options, new Options(repository.udpInfo())));
    }

    /** @return false when nothing was sent (no name, or a request is running). */
    public boolean create(String name, String type, String via) {
        if (name == null || name.trim().isEmpty()) {
            error.setValue(UiText.res(R.string.udp_name_missing));
            return false;
        }
        if (Boolean.TRUE.equals(busy.getValue()) || credentials.getValue() != null) return false;
        run(() -> Live.set(credentials, repository.provisionUdpDevice(name.trim(), type, via)));
        return true;
    }

    /** Once per screen: a second rotation would invalidate the key just shown. */
    public void rotate(String deviceId) {
        if (rotateRequested) return;
        rotateRequested = true;
        run(() -> Live.set(credentials, repository.rotateUdpKey(deviceId)));
    }

    public boolean rotateRequested() {
        return rotateRequested;
    }

    private interface Action {
        void run() throws NexusException;
    }

    private void run(Action action) {
        busy.setValue(true);
        error.setValue(null);
        io.execute(() -> {
            try {
                action.run();
            } catch (NexusException e) {
                Live.set(error, Errors.of(e));
            } finally {
                Live.set(busy, false);
            }
        });
    }
}
