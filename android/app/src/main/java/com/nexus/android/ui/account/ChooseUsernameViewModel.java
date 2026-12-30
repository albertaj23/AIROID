package com.nexus.android.ui.account;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.R;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.OneShot;
import com.nexus.android.ui.UiText;
import com.nexus.core.NexusApiException;
import com.nexus.core.NexusException;
import com.nexus.core.dto.GoogleSignupOffer;
import java.util.concurrent.Executor;

/**
 * Finishes a Google sign-up (ADR-0019). The offer holds the hub's ticket, a secret that lives here
 * in memory only: without it (the app was closed meanwhile) the person starts again with Google.
 */
public final class ChooseUsernameViewModel extends ViewModel {
    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<Boolean> busy = new MutableLiveData<>(false);
    private final MutableLiveData<UiText> error = new MutableLiveData<>();
    private final MutableLiveData<Boolean> expired = new MutableLiveData<>(false);
    private final MutableLiveData<OneShot<Boolean>> done = new MutableLiveData<>();
    private GoogleSignupOffer offer;

    public ChooseUsernameViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<Boolean> busy() {
        return busy;
    }

    public LiveData<UiText> error() {
        return error;
    }

    /** The ticket is missing, too old or used: all the same to the person. */
    public LiveData<Boolean> expired() {
        return expired;
    }

    public LiveData<OneShot<Boolean>> done() {
        return done;
    }

    /** Returns the offer in use (the first one given), or null once there is none. */
    public GoogleSignupOffer open(GoogleSignupOffer given) {
        if (offer == null) offer = given;
        if (offer == null || offer.ticket == null) expired.setValue(true);
        return offer;
    }

    /** An empty password means none. */
    public void submit(String username, String password, String confirm) {
        if (Boolean.TRUE.equals(busy.getValue()) || offer == null || Boolean.TRUE.equals(expired.getValue())) return;
        String name = username == null ? "" : username.trim();
        boolean noPassword = (password == null || password.isEmpty()) && (confirm == null || confirm.isEmpty());
        UiText problem = name.isEmpty() ? UiText.res(R.string.account_fields_missing)
                : noPassword ? null : AccountForm.checkPassword(password, confirm);
        if (problem != null) {
            error.setValue(problem);
            return;
        }
        String ticket = offer.ticket;
        busy.setValue(true);
        error.setValue(null);
        io.execute(() -> {
            try {
                repository.googleSignUp(ticket, name, noPassword ? null : password);
                repository.startRealtime();
                try {
                    repository.refreshMe(); // so the next screen knows there is no network yet
                } catch (NexusException ignored) {
                    // The device list asks again.
                }
                Live.set(done, new OneShot<>(true));
            } catch (NexusException e) {
                NexusApiException api = e instanceof NexusApiException a ? a : null;
                if (api != null && (api.isGone() || api.status() == 401 || api.isNotFound())) Live.set(expired, true);
                else if (api != null && "email_in_use".equals(api.reason())) Live.set(error, UiText.res(R.string.google_email_in_use));
                else Live.set(error, SignupViewModel.message(e));
            } finally {
                Live.set(busy, false);
            }
        });
    }
}
