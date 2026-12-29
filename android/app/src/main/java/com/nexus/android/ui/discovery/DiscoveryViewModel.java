package com.nexus.android.ui.discovery;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.R;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.OneShot;
import com.nexus.android.ui.UiText;
import com.nexus.core.NexusException;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.DiscoveryCandidate;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executor;

/**
 * Discovery (FR-DISC-02/05): list candidates, scan, approve (optionally renamed) or reject. The hub
 * decides everything; a candidate is not manageable until approved.
 */
public final class DiscoveryViewModel extends ViewModel {
    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<List<DiscoveryCandidate>> items = new MutableLiveData<>(new ArrayList<>());
    private final MutableLiveData<Boolean> busy = new MutableLiveData<>(false);
    private final MutableLiveData<OneShot<UiText>> message = new MutableLiveData<>();
    private boolean started;

    public DiscoveryViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<List<DiscoveryCandidate>> items() {
        return items;
    }

    public LiveData<Boolean> busy() {
        return busy;
    }

    public LiveData<OneShot<UiText>> message() {
        return message;
    }

    /** Loads the current candidates once (no-op after rotation). */
    public void start() {
        if (started) return;
        started = true;
        refresh();
    }

    public void refresh() {
        run(repository::candidates, null);
    }

    /** {@code POST /discovery/scan} with body {} (all sources). */
    public void scan() {
        run(repository::scanDiscovery, null);
    }

    public void approve(DiscoveryCandidate c, String name) {
        busy.setValue(true);
        io.execute(() -> {
            try {
                Device d = repository.approveCandidate(c.id, name);
                Live.set(message, new OneShot<>(UiText.res(R.string.discovery_approved, d != null && d.name != null ? d.name : c.name)));
                Live.set(items, repository.candidates());
            } catch (NexusException e) {
                Live.set(message, new OneShot<>(Errors.of(e)));
            } finally {
                Live.set(busy, false);
            }
        });
    }

    public void reject(DiscoveryCandidate c) {
        busy.setValue(true);
        io.execute(() -> {
            try {
                repository.rejectCandidate(c.id);
                Live.set(message, new OneShot<>(UiText.res(R.string.discovery_rejected)));
                Live.set(items, repository.candidates());
            } catch (NexusException e) {
                Live.set(message, new OneShot<>(Errors.of(e)));
            } finally {
                Live.set(busy, false);
            }
        });
    }

    private interface Load {
        List<DiscoveryCandidate> get() throws NexusException;
    }

    private void run(Load load, UiText done) {
        busy.setValue(true);
        io.execute(() -> {
            try {
                Live.set(items, load.get());
                if (done != null) Live.set(message, new OneShot<>(done));
            } catch (NexusException e) {
                Live.set(message, new OneShot<>(Errors.of(e)));
            } finally {
                Live.set(busy, false);
            }
        });
    }
}
