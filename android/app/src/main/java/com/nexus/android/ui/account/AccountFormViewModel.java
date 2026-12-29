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
import com.nexus.core.OneTimeCode;
import com.nexus.core.dto.SetupStatus;
import java.util.concurrent.Executor;

/**
 * First-run setup (ADR-0008): creates the first admin with the typed one-time code and signs in.
 * The code is passed straight to the repository and kept nowhere else.
 */
public final class AccountFormViewModel extends ViewModel {
    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<Boolean> busy = new MutableLiveData<>(false);
    private final MutableLiveData<UiText> error = new MutableLiveData<>();
    private final MutableLiveData<OneShot<Boolean>> done = new MutableLiveData<>();
    /** Setup: whether the hub asks this phone for the code (it always does from a phone). */
    private final MutableLiveData<Boolean> codeRequired = new MutableLiveData<>(true);
    /** Setup: the hub already has an account (409, or needsSetup false): offer "Sign in instead". */
    private final MutableLiveData<Boolean> alreadySetUp = new MutableLiveData<>(false);
    private boolean statusChecked;

    public AccountFormViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<Boolean> busy() {
        return busy;
    }

    public LiveData<UiText> error() {
        return error;
    }

    /** Fires once after the account was created and signed in. */
    public LiveData<OneShot<Boolean>> done() {
        return done;
    }

    public LiveData<Boolean> codeRequired() {
        return codeRequired;
    }

    public LiveData<Boolean> alreadySetUp() {
        return alreadySetUp;
    }

    public String serverDisplay() {
        return repository.server() == null ? "" : repository.server().display();
    }

    /** Re-reads {@code GET /auth/setup} (another device may have finished it). */
    public void checkStatus() {
        if (statusChecked) return;
        statusChecked = true;
        io.execute(() -> {
            try {
                SetupStatus s = repository.setupStatus();
                if (s == null) return;
                Live.set(codeRequired, !Boolean.FALSE.equals(s.codeRequired));
                if (Boolean.FALSE.equals(s.needsSetup)) {
                    Live.set(alreadySetUp, true);
                    Live.set(error, UiText.res(R.string.first_run_already));
                }
            } catch (NexusException ignored) {
                // Keep the form; submitting shows the hub's error.
            }
        });
    }

    public void submit(String code, String username, String password, String confirm) {
        if (Boolean.TRUE.equals(busy.getValue())) return;
        UiText problem = AccountForm.check(username, password, confirm);
        boolean needCode = !Boolean.FALSE.equals(codeRequired.getValue());
        if (problem == null && needCode && OneTimeCode.clean(code).isEmpty()) problem = UiText.res(R.string.account_code_missing);
        if (problem != null) {
            error.setValue(problem);
            return;
        }
        busy.setValue(true);
        error.setValue(null);
        String user = username.trim();
        io.execute(() -> {
            try {
                repository.completeSetup(user, password, code);
                repository.startRealtime();
                Live.set(done, new OneShot<>(true));
            } catch (NexusException e) {
                if (e instanceof NexusApiException api && api.isConflict()) Live.set(alreadySetUp, true);
                Live.set(error, Errors.of(e));
            } finally {
                Live.set(busy, false);
            }
        });
    }
}
