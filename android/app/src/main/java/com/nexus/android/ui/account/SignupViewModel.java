package com.nexus.android.ui.account;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.R;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.OneShot;
import com.nexus.android.ui.UiText;
import com.nexus.core.NexusApiException;
import com.nexus.core.NexusException;
import com.nexus.core.dto.SetupStatus;
import java.util.concurrent.Executor;

/** Open sign-up: the hub judges the username and password; the password is not kept here. */
public final class SignupViewModel extends ViewModel {
    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<Boolean> busy = new MutableLiveData<>(false);
    private final MutableLiveData<UiText> error = new MutableLiveData<>();
    private final MutableLiveData<OneShot<Boolean>> done = new MutableLiveData<>();
    private final MutableLiveData<Boolean> emailRequired = new MutableLiveData<>();

    public SignupViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<Boolean> busy() {
        return busy;
    }

    public LiveData<UiText> error() {
        return error;
    }

    public LiveData<OneShot<Boolean>> done() {
        return done;
    }

    public String serverDisplay() {
        return repository.server() == null ? "" : repository.server().display();
    }

    /** True when the hub sends mail and wants an address with a new account. */
    public LiveData<Boolean> emailRequired() {
        return emailRequired;
    }

    /** Asks once; if the hub cannot be asked, sign-up stays without the field and it judges. */
    public void load() {
        if (emailRequired.getValue() != null) return;
        io.execute(() -> {
            try {
                SetupStatus s = repository.setupStatus();
                Live.set(emailRequired, s != null && Boolean.TRUE.equals(s.emailRequired));
            } catch (NexusException ignored) {
                // Submitting will explain an unreachable hub.
            }
        });
    }

    public void submit(String username, String email, String password, String confirm) {
        if (Boolean.TRUE.equals(busy.getValue())) return;
        UiText problem = AccountForm.check(username, password, confirm);
        boolean wantsEmail = Boolean.TRUE.equals(emailRequired.getValue());
        String address = email == null ? "" : email.trim();
        if (problem == null && wantsEmail && address.isEmpty()) problem = UiText.res(R.string.signup_email_missing);
        if (problem != null) {
            error.setValue(problem);
            return;
        }
        busy.setValue(true);
        error.setValue(null);
        io.execute(() -> {
            try {
                repository.signup(username.trim(), password, wantsEmail ? address : null);
                repository.startRealtime();
                try {
                    repository.refreshMe(); // so the next screen knows there is no network yet
                } catch (NexusException ignored) {
                    // The device list asks again.
                }
                Live.set(done, new OneShot<>(true));
            } catch (NexusException e) {
                Live.set(error, message(e));
            } finally {
                Live.set(busy, false);
            }
        });
    }

    static UiText message(NexusException e) {
        if (!(e instanceof NexusApiException)) return Errors.of(e);
        NexusApiException api = (NexusApiException) e;
        if (api.isRateLimited()) {
            int seconds = (int) Math.min(Integer.MAX_VALUE, api.retryAfterSeconds());
            if (seconds <= 0) return Errors.of(e);
            if (seconds < 120) return UiText.plural(R.plurals.signup_retry_seconds, seconds, seconds);
            int minutes = (seconds + 59) / 60;
            return UiText.plural(R.plurals.signup_retry_minutes, minutes, minutes);
        }
        if (api.isForbidden()) return UiText.res(R.string.signup_off);
        switch (api.reason()) {
            case "setup_required":
                return UiText.res(R.string.signup_setup_required);
            case "username_taken":
                return UiText.res(R.string.signup_username_taken);
            case "account_limit":
                return UiText.res(R.string.signup_account_limit);
            default:
                return Errors.of(e);
        }
    }
}
