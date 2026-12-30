package com.nexus.android.ui.account;

import com.nexus.android.ui.GoogleMessages;
import com.nexus.android.system.GoogleIdTokens;
import com.nexus.core.dto.SetupStatus;
import com.nexus.core.dto.GoogleAccountStatus;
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
import com.nexus.core.dto.SessionSummary;
import com.nexus.core.dto.User;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executor;

/**
 * The Account screen (ADR-0008): who I am, change password, my sessions (this phone first) with
 * sign out one / all others, and sign out. Every failure shows the hub's message.
 */
public final class AccountViewModel extends ViewModel {
    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<List<SessionSummary>> sessions = new MutableLiveData<>(new ArrayList<>());
    private final MutableLiveData<Boolean> busy = new MutableLiveData<>(false);
    private final MutableLiveData<UiText> error = new MutableLiveData<>();
    private final MutableLiveData<OneShot<UiText>> message = new MutableLiveData<>();
    private final MutableLiveData<OneShot<Boolean>> signedOut = new MutableLiveData<>();
    private final MutableLiveData<String> googleClientId = new MutableLiveData<>();
    private final MutableLiveData<Boolean> canSendMail = new MutableLiveData<>();

    public AccountViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<User> user() {
        return repository.user();
    }

    /** This phone's session first, then the others as the hub lists them. */
    public LiveData<List<SessionSummary>> sessions() {
        return sessions;
    }

    public LiveData<Boolean> busy() {
        return busy;
    }

    /** A failure to show on the screen (e.g. the sessions could not be loaded). */
    public LiveData<UiText> error() {
        return error;
    }

    /** A one-time confirmation or error (toast). */
    public LiveData<OneShot<UiText>> message() {
        return message;
    }

    public LiveData<OneShot<Boolean>> signedOut() {
        return signedOut;
    }

    public LiveData<GoogleAccountStatus> google() {
        return repository.google();
    }

    /** The hub's web client id, for "Link Google"; null until known. */
    public LiveData<String> googleClientId() {
        return googleClientId;
    }

    /** Whether the hub can send mail; null until it has said. */
    public LiveData<Boolean> canSendMail() {
        return canSendMail;
    }

    public void deleteWithPassword(String password) {
        if (password == null || password.isEmpty()) {
            error.setValue(UiText.res(R.string.delete_needs_password));
            return;
        }
        delete(password, null);
    }

    public void deleteWithGoogle(String idToken) {
        delete(null, idToken);
    }

    /** A refusal (the last admin of a network, say) stays on the screen, in the hub's words. */
    private void delete(String password, String idToken) {
        run(() -> {
            repository.deleteAccount(password, idToken);
            Live.set(signedOut, new OneShot<>(true));
            return UiText.res(R.string.delete_done);
        }, true);
    }

    public void load() {
        run(() -> {
            repository.refreshMe();
            loadGoogleClientId();
            reloadSessions();
            return null;
        }, true);
    }

    /** Local checks are only "filled in" and "the two match"; the hub judges the password. */
    public boolean changePassword(String current, String next, String confirm) {
        UiText problem = current == null || current.isEmpty() ? UiText.res(R.string.account_fields_missing)
                : AccountForm.checkPassword(next, confirm);
        if (problem != null) {
            message.setValue(new OneShot<>(problem));
            return false;
        }
        run(() -> {
            repository.changePassword(current, next);
            reloadSessions();
            return UiText.res(R.string.account_password_changed);
        }, false);
        return true;
    }

    /** Signs out another session; this phone's own session is a plain sign-out. */
    public void revoke(SessionSummary s) {
        if (Boolean.TRUE.equals(s.current)) {
            signOut();
            return;
        }
        run(() -> {
            repository.revokeSession(s.id);
            reloadSessions();
            return UiText.res(R.string.account_session_revoked);
        }, false);
    }

    public void revokeOthers() {
        run(() -> {
            int n = repository.revokeOtherSessions();
            reloadSessions();
            return UiText.plural(R.plurals.account_signed_out_others, n, n);
        }, false);
    }

    public void linkGoogle(String idToken, String currentPassword) {
        run(() -> {
            repository.linkGoogle(idToken, currentPassword);
            return UiText.res(R.string.google_linked);
        }, false);
    }

    public void unlinkGoogle() {
        run(() -> {
            repository.unlinkGoogle();
            return UiText.res(R.string.google_unlinked);
        }, false);
    }

    public void googleFailed(GoogleIdTokens.Failure failure) {
        message.setValue(new OneShot<>(GoogleMessages.of(failure)));
    }

    /**
     * The id is null when the hub offers no Google to this phone; a failure just leaves the "use the
     * web app" note. Not gated on {@link #google()}: its value is posted and may not have landed yet.
     */
    private void loadGoogleClientId() {
        try {
            SetupStatus setup = repository.setupStatus();
            Live.set(canSendMail, Boolean.TRUE.equals(setup.recovery));
            if (setup.google != null) Live.set(googleClientId, setup.google.clientId);
        } catch (NexusException ignored) {
            // Offline: the sessions call reports it.
        }
    }

    public void signOut() {
        io.execute(() -> {
            repository.logout();
            Live.set(signedOut, new OneShot<>(true));
        });
    }

    private void reloadSessions() throws NexusException {
        List<SessionSummary> all = repository.sessions();
        List<SessionSummary> sorted = new ArrayList<>();
        for (SessionSummary s : all) if (Boolean.TRUE.equals(s.current)) sorted.add(s);
        for (SessionSummary s : all) if (!Boolean.TRUE.equals(s.current)) sorted.add(s);
        Live.set(sessions, sorted);
    }

    private interface Action {
        UiText run() throws NexusException;
    }

    private void run(Action action, boolean showOnScreen) {
        busy.setValue(true);
        io.execute(() -> {
            try {
                UiText done = action.run();
                Live.set(error, null);
                if (done != null) Live.set(message, new OneShot<>(done));
            } catch (NexusException e) {
                if (showOnScreen) Live.set(error, Errors.of(e));
                else Live.set(message, new OneShot<>(Errors.of(e)));
            } finally {
                Live.set(busy, false);
            }
        });
    }
}
