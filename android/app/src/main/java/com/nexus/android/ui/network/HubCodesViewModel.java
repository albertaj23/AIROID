package com.nexus.android.ui.network;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.UiText;
import com.nexus.core.NexusException;
import com.nexus.core.dto.HubCode;
import com.nexus.core.dto.IssuedHubCode;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executor;

/** The hub owner's codes (each lets one account create a network): make, list, revoke. */
public final class HubCodesViewModel extends ViewModel {
    private interface Action {
        void run() throws NexusException;
    }

    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<List<HubCode>> codes = new MutableLiveData<>();
    private final MutableLiveData<IssuedHubCode> issued = new MutableLiveData<>();
    private final MutableLiveData<Boolean> busy = new MutableLiveData<>(false);
    private final MutableLiveData<UiText> error = new MutableLiveData<>();

    public HubCodesViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<List<HubCode>> codes() {
        return codes;
    }

    /** A code just made: in memory only. */
    public LiveData<IssuedHubCode> issued() {
        return issued;
    }

    public LiveData<Boolean> busy() {
        return busy;
    }

    public LiveData<UiText> error() {
        return error;
    }

    public void load() {
        run(() -> {});
    }

    public void make() {
        run(() -> Live.set(issued, repository.makeHubCode()));
    }

    public void revoke(String id) {
        run(() -> {
            repository.revokeHubCode(id);
            IssuedHubCode shown = issued.getValue();
            if (shown != null && shown.id.equals(id)) Live.set(issued, null);
        });
    }

    private void run(Action action) {
        if (Boolean.TRUE.equals(busy.getValue())) return;
        busy.setValue(true);
        io.execute(() -> {
            try {
                action.run();
                Live.set(codes, new ArrayList<>(repository.hubCodes()));
                Live.set(error, null);
            } catch (NexusException e) {
                Live.set(error, Errors.of(e));
            } finally {
                Live.set(busy, false);
            }
        });
    }
}
