package com.nexus.android.ui.account;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.R;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.UiText;
import com.nexus.core.NexusException;
import com.nexus.core.dto.SetupStatus;
import java.util.concurrent.Executor;

/** Forgot password (ADR-0019). The answer is the same whatever was typed. */
public final class ForgotPasswordViewModel extends ViewModel {
    public enum Stage { LOADING, FAILED, NO_MAIL, FORM, SENT }

    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<Stage> stage = new MutableLiveData<>(Stage.LOADING);
    private final MutableLiveData<Boolean> busy = new MutableLiveData<>(false);
    private final MutableLiveData<UiText> error = new MutableLiveData<>();
    private boolean asked;

    public ForgotPasswordViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<Stage> stage() {
        return stage;
    }

    public LiveData<Boolean> busy() {
        return busy;
    }

    public LiveData<UiText> error() {
        return error;
    }

    public void load() {
        if (asked) return;
        asked = true;
        stage.setValue(Stage.LOADING);
        error.setValue(null);
        io.execute(() -> {
            try {
                SetupStatus s = repository.setupStatus();
                Live.set(stage, s != null && Boolean.TRUE.equals(s.recovery) ? Stage.FORM : Stage.NO_MAIL);
            } catch (NexusException e) {
                asked = false; // "Try again" asks again
                Live.set(error, Errors.of(e));
                Live.set(stage, Stage.FAILED);
            }
        });
    }

    public void send(String identifier) {
        if (Boolean.TRUE.equals(busy.getValue())) return;
        String who = identifier == null ? "" : identifier.trim();
        if (who.isEmpty()) {
            error.setValue(UiText.res(R.string.forgot_missing));
            return;
        }
        busy.setValue(true);
        error.setValue(null);
        io.execute(() -> {
            try {
                repository.forgotPassword(who);
                Live.set(stage, Stage.SENT);
            } catch (NexusException e) {
                Live.set(error, Errors.of(e));
            } finally {
                Live.set(busy, false);
            }
        });
    }
}
