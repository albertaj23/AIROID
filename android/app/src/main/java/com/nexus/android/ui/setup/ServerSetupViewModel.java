package com.nexus.android.ui.setup;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.R;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.system.HubScanner;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.OneShot;
import com.nexus.android.ui.UiText;
import com.nexus.core.HubLink;
import com.nexus.core.NexusException;
import com.nexus.core.ServerConfig;
import com.nexus.core.dto.HealthResponse;
import java.util.List;
import java.util.concurrent.Executor;

/**
 * Hub address entry (SRS §8.2): manual host/port with a connectivity test, a {@code nexus://connect}
 * pairing link (URL only, AND-003) and "Find hubs on this network" (NSD). Nothing changes the
 * configured hub until Save; switching away from a configured hub is confirmed first.
 */
public final class ServerSetupViewModel extends ViewModel {
    /** Result of the last "Test connection". */
    public static final class Status {
        public final boolean busy;
        public final boolean ok;
        public final UiText message;

        Status(boolean busy, boolean ok, UiText message) {
            this.busy = busy;
            this.ok = ok;
            this.message = message;
        }
    }

    /** "Switch hub from A to B?" — asked before a link pre-fills, or Save changes, the hub. */
    public static final class SwitchPrompt {
        public final ServerConfig from;
        public final ServerConfig to;
        /** B has no stored session: the user will need to sign in again. */
        public final boolean needsSignIn;
        /** True for a pairing link (confirming pre-fills the form); false for Save. */
        public final boolean fromLink;

        SwitchPrompt(ServerConfig from, ServerConfig to, boolean needsSignIn, boolean fromLink) {
            this.from = from;
            this.to = to;
            this.needsSignIn = needsSignIn;
            this.fromLink = fromLink;
        }
    }

    private final NexusRepository repository;
    private final Executor io;
    private final HubScanner scanner;
    private final MutableLiveData<Status> status = new MutableLiveData<>(new Status(false, false, null));
    private final MutableLiveData<OneShot<Boolean>> saved = new MutableLiveData<>();
    private final MutableLiveData<OneShot<ServerConfig>> prefill = new MutableLiveData<>();
    private final MutableLiveData<OneShot<SwitchPrompt>> confirmSwitch = new MutableLiveData<>();
    private final MutableLiveData<Boolean> scanning = new MutableLiveData<>(false);
    private final MutableLiveData<OneShot<List<HubScanner.Hub>>> scanResults = new MutableLiveData<>();
    /** A switch the user already confirmed (from a link), so Save does not ask twice. */
    private ServerConfig confirmed;

    public ServerSetupViewModel(NexusRepository repository, Executor io, HubScanner scanner) {
        this.repository = repository;
        this.io = io;
        this.scanner = scanner;
    }

    public LiveData<Status> status() {
        return status;
    }

    /** Fires once after saving; the value says whether a session already exists for this hub. */
    public LiveData<OneShot<Boolean>> saved() {
        return saved;
    }

    /** Fill the form with this hub (from a link or a scan result); nothing is saved. */
    public LiveData<OneShot<ServerConfig>> prefill() {
        return prefill;
    }

    public LiveData<OneShot<SwitchPrompt>> confirmSwitch() {
        return confirmSwitch;
    }

    public LiveData<Boolean> scanning() {
        return scanning;
    }

    /** Hubs found by the last scan (empty = "none found"). */
    public LiveData<OneShot<List<HubScanner.Hub>>> scanResults() {
        return scanResults;
    }

    /** The last saved hub, to prefill the form (null on first launch). */
    public ServerConfig current() {
        return repository.server();
    }

    public void testConnection(String host, String port) {
        ServerConfig config = parse(host, port);
        if (config == null) return;
        status.setValue(new Status(true, false, UiText.res(R.string.setup_testing, config.display())));
        io.execute(() -> {
            try {
                HealthResponse h = repository.testConnection(config);
                String version = h == null || h.version == null ? "?" : h.version;
                Live.set(status, new Status(false, true, UiText.res(R.string.setup_ok, version)));
            } catch (NexusException e) {
                Live.set(status, new Status(false, false, Errors.of(e)));
            }
        });
    }

    /**
     * A {@code nexus://connect?url=…} link (deep link / QR). Only the URL is read. A link to a hub
     * other than the configured one asks for confirmation before anything changes.
     */
    public void openLink(String link) {
        ServerConfig target;
        try {
            target = HubLink.parse(link);
        } catch (IllegalArgumentException e) {
            status.setValue(new Status(false, false, UiText.res(R.string.setup_link_invalid, e.getMessage())));
            return;
        }
        ServerConfig current = repository.server();
        if (current != null && !current.equals(target)) {
            confirmSwitch.setValue(new OneShot<>(new SwitchPrompt(current, target, !repository.hasSession(target), true)));
            return;
        }
        fill(target);
    }

    /** The user accepted a {@link SwitchPrompt}. */
    public void confirm(SwitchPrompt prompt) {
        confirmed = prompt.to;
        if (prompt.fromLink) fill(prompt.to);
        else doSave(prompt.to);
    }

    /**
     * A hub picked from the scan results. Its addresses are tried in order (same subnet first, see
     * {@link HubScanner}) with {@code GET /health}; the first that answers fills the form. If none
     * answers, the preferred one is filled in with a hint.
     */
    public void choose(HubScanner.Hub hub) {
        status.setValue(new Status(true, false, UiText.res(R.string.setup_testing, hub.preferred().display())));
        io.execute(() -> {
            for (ServerConfig candidate : hub.addresses) {
                try {
                    HealthResponse h = repository.testConnection(candidate);
                    String version = h == null || h.version == null ? "?" : h.version;
                    Live.set(prefill, new OneShot<>(candidate));
                    Live.set(status, new Status(false, true, UiText.res(R.string.setup_ok, version)));
                    return;
                } catch (NexusException e) {
                    // Try the next advertised address (a VPN or virtual interface may come first).
                }
            }
            Live.set(prefill, new OneShot<>(hub.preferred()));
            Live.set(status, new Status(false, false, UiText.res(R.string.setup_scan_unreachable, hub.name)));
        });
    }

    public void save(String host, String port) {
        ServerConfig config = parse(host, port);
        if (config == null) return;
        ServerConfig current = repository.server();
        if (current != null && !current.equals(config) && !config.equals(confirmed)) {
            confirmSwitch.setValue(new OneShot<>(new SwitchPrompt(current, config, !repository.hasSession(config), false)));
            return;
        }
        doSave(config);
    }

    /** "Find hubs on this network": about {@link HubScanner#SCAN_TIMEOUT_MS}, then the results. */
    public void scanForHubs() {
        if (Boolean.TRUE.equals(scanning.getValue())) return;
        boolean started = scanner.scan(hubs -> {
            Live.set(scanning, false);
            Live.set(scanResults, new OneShot<>(hubs));
            Live.set(status, new Status(false, false, hubs.isEmpty() ? UiText.res(R.string.setup_scan_none) : null));
        });
        if (started && scanner.isScanning()) {
            scanning.setValue(true);
            status.setValue(new Status(true, false, UiText.res(R.string.setup_scanning)));
        }
    }

    private void fill(ServerConfig hub) {
        prefill.setValue(new OneShot<>(hub));
        status.setValue(new Status(false, false, UiText.res(R.string.setup_prefilled, hub.display())));
    }

    private void doSave(ServerConfig config) {
        repository.saveServer(config);
        saved.setValue(new OneShot<>(repository.isLoggedIn()));
    }

    private ServerConfig parse(String host, String port) {
        try {
            return ServerConfig.parse(host, port);
        } catch (IllegalArgumentException e) {
            status.setValue(new Status(false, false, UiText.raw(e.getMessage())));
            return null;
        }
    }

    @Override
    protected void onCleared() {
        scanner.cancel();
    }

}
