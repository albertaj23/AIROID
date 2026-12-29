package com.nexus.android.ui.network;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.R;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.UiText;
import com.nexus.core.NexusException;
import com.nexus.core.dto.CreateNetworkResponse;
import java.util.concurrent.Executor;

/** Create a network; the answer's join code lives only here, so it is shown once. */
public final class CreateNetworkViewModel extends ViewModel {
    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<Boolean> busy = new MutableLiveData<>(false);
    private final MutableLiveData<UiText> error = new MutableLiveData<>();
    private final MutableLiveData<CreateNetworkResponse> made = new MutableLiveData<>();

    public CreateNetworkViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<Boolean> busy() {
        return busy;
    }

    public LiveData<UiText> error() {
        return error;
    }

    public LiveData<CreateNetworkResponse> made() {
        return made;
    }

    /** {@code hubCode} is null for the hub's owner, who needs none. */
    public void create(String name, String hubCode) {
        if (Boolean.TRUE.equals(busy.getValue()) || made.getValue() != null) return;
        if (name.trim().isEmpty() || (hubCode != null && hubCode.trim().isEmpty())) {
            error.setValue(UiText.res(R.string.account_fields_missing));
            return;
        }
        busy.setValue(true);
        error.setValue(null);
        io.execute(() -> {
            try {
                Live.set(made, repository.createNetwork(name.trim(), hubCode));
            } catch (NexusException e) {
                Live.set(error, Errors.of(e));
            } finally {
                Live.set(busy, false);
            }
        });
    }
}
