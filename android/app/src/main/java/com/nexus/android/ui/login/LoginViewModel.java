package com.nexus.android.ui.login;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.R;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.system.GoogleIdTokens;
import com.nexus.android.ui.GoogleMessages;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.OneShot;
import com.nexus.android.ui.UiText;
import com.nexus.core.NexusApiException;
import com.nexus.core.NexusException;
import com.nexus.core.dto.GoogleSignupOffer;
import com.nexus.core.dto.SetupStatus;
import java.util.concurrent.Executor;

/**
 * Sign-in (FR-AUTH-01, LoginRequest clientType android). The token is stored by the repository.
 * Before showing the form it asks the hub {@code GET /auth/setup} (ADR-0008): a hub without any
 * account sends the user to "Create the admin account" instead.
 */
public final class LoginViewModel extends ViewModel {
    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<Boolean> busy = new MutableLiveData<>(false);
    private final MutableLiveData<UiText> error = new MutableLiveData<>();
    private final MutableLiveData<OneShot<Boolean>> loggedIn = new MutableLiveData<>();
    private final MutableLiveData<OneShot<Boolean>> needsSetup = new MutableLiveData<>();
    private final MutableLiveData<String> googleClientId = new MutableLiveData<>();
    private final MutableLiveData<Boolean> signupOpen = new MutableLiveData<>(false);
    private final MutableLiveData<OneShot<GoogleSignupOffer>> chooseUsername = new MutableLiveData<>();
    private boolean setupChecked;

    public LoginViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<Boolean> busy() {
        return busy;
    }

    public LiveData<UiText> error() {
        return error;
    }

    public LiveData<OneShot<Boolean>> loggedIn() {
        return loggedIn;
    }

    /** Fires once when the hub has no account yet: show first-run setup instead. */
    public LiveData<OneShot<Boolean>> needsSetup() {
        return needsSetup;
    }

    /** The hub's web client id once it says Google sign-in is configured; null hides the button. */
    public LiveData<String> googleClientId() {
        return googleClientId;
    }

    /** True only once the hub says it takes new accounts; older hubs never do. */
    public LiveData<Boolean> signupOpen() {
        return signupOpen;
    }

    public String serverDisplay() {
        return repository.server() == null ? "" : repository.server().display();
    }

    /**
     * Asks the hub whether it still needs its first account (once per screen). Any failure (hub
     * unreachable, or an older hub without the route) leaves the sign-in form as it is.
     */
    public void checkSetup() {
        if (setupChecked) return;
        setupChecked = true;
        io.execute(() -> {
            try {
                SetupStatus s = repository.setupStatus();
                if (s == null) return;
                if (Boolean.TRUE.equals(s.needsSetup)) {
                    Live.set(needsSetup, new OneShot<>(true));
                    return;
                }
                Live.set(signupOpen, Boolean.TRUE.equals(s.signupOpen));
                if (s.google != null && s.google.clientId != null && !s.google.clientId.isEmpty()) {
                    Live.set(googleClientId, s.google.clientId);
                }
            } catch (NexusException ignored) {
                // Sign-in stays available; its own error will explain an unreachable hub.
            }
        });
    }

    public void login(String username, String password) {
        if (Boolean.TRUE.equals(busy.getValue())) return;
        if (username == null || username.trim().isEmpty() || password == null || password.isEmpty()) {
            error.setValue(UiText.res(R.string.login_missing));
            return;
        }
        signIn(() -> repository.login(username.trim(), password));
    }

    /** "Continue with Google" was tapped; false while another sign-in is running. */
    public boolean startGoogle() {
        if (Boolean.TRUE.equals(busy.getValue())) return false;
        busy.setValue(true);
        error.setValue(null);
        return true;
    }

    /** A Google account with no account here: go on to choose a username. */
    public LiveData<OneShot<GoogleSignupOffer>> chooseUsername() {
        return chooseUsername;
    }

    public void googleToken(String idToken, String nonce) {
        busy.setValue(true);
        error.setValue(null);
        io.execute(() -> {
            try {
                GoogleSignupOffer offer = repository.googleSignIn(idToken, nonce);
                if (offer != null) {
                    Live.set(chooseUsername, new OneShot<>(offer));
                } else {
                    repository.startRealtime();
                    Live.set(loggedIn, new OneShot<>(true));
                }
            } catch (NexusException e) {
                Live.set(error, googleError(e));
            } finally {
                Live.set(busy, false);
            }
        });
    }

    private static UiText googleError(NexusException e) {
        if (e instanceof NexusApiException api && "email_in_use".equals(api.reason())) {
            return UiText.res(R.string.google_email_in_use);
        }
        return Errors.of(e);
    }

    public void googleFailed(GoogleIdTokens.Failure failure) {
        busy.setValue(false);
        error.setValue(GoogleMessages.of(failure));
    }

    private interface SignIn {
        void run() throws NexusException;
    }

    private void signIn(SignIn attempt) {
        busy.setValue(true);
        error.setValue(null);
        io.execute(() -> {
            try {
                attempt.run();
                repository.startRealtime();
                Live.set(loggedIn, new OneShot<>(true));
            } catch (NexusException e) {
                Live.set(error, Errors.of(e));
            } finally {
                Live.set(busy, false);
            }
        });
    }
}
