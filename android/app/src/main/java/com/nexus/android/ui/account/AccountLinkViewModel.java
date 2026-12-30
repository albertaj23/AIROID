package com.nexus.android.ui.account;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.R;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.system.GoogleIdTokens;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.GoogleMessages;
import com.nexus.android.ui.OneShot;
import com.nexus.android.ui.UiText;
import com.nexus.core.AccountUrl;
import com.nexus.core.NexusApiException;
import com.nexus.core.NexusException;
import com.nexus.core.ServerConfig;
import com.nexus.core.dto.AccountTokenInfo;
import com.nexus.core.dto.SetupStatus;
import java.util.concurrent.Executor;

/**
 * Join, password reset and email confirmation from a link (ADR-0014, ADR-0019). Nothing is sent to a hub other than the
 * configured one until the user confirms it (as with pairing links, AND-003). The token stays in
 * memory and is only ever sent in request bodies.
 */
public final class AccountLinkViewModel extends ViewModel {
    public enum Stage {
        LOADING,
        /** The link names another hub: ask before switching. */
        CONFIRM_HUB,
        /** A link without an address, and no hub configured yet. */
        NO_HUB,
        INVALID,
        EXPIRED,
        /** The hub could not be asked; retry. */
        FAILED,
        FORM,
        /** The password was reset. */
        RESET_DONE,
        /** Confirm an email address: nothing is sent until the button (mail scanners open links). */
        VERIFY,
        VERIFY_DONE
    }

    public static final class Screen {
        public final Stage stage;
        /** Null for an invalid link. */
        public final AccountUrl.Kind kind;
        public final UiText message;
        public final AccountTokenInfo info;
        public final String googleClientId;

        Screen(Stage stage, AccountUrl.Kind kind, UiText message, AccountTokenInfo info, String googleClientId) {
            this.stage = stage;
            this.kind = kind;
            this.message = message;
            this.info = info;
            this.googleClientId = googleClientId;
        }
    }

    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<Screen> screen = new MutableLiveData<>();
    private final MutableLiveData<Boolean> busy = new MutableLiveData<>(false);
    private final MutableLiveData<UiText> error = new MutableLiveData<>();
    private final MutableLiveData<OneShot<Boolean>> signedIn = new MutableLiveData<>();
    private String opened;
    private AccountUrl link;

    public AccountLinkViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<Screen> screen() {
        return screen;
    }

    public LiveData<Boolean> busy() {
        return busy;
    }

    public LiveData<UiText> error() {
        return error;
    }

    /** Fires once after joining. */
    public LiveData<OneShot<Boolean>> signedIn() {
        return signedIn;
    }

    public String serverDisplay() {
        return repository.server() == null ? "" : repository.server().display();
    }

    public boolean isLoggedIn() {
        return repository.isLoggedIn();
    }

    /** Opens a link; the same link again (rotation) keeps the current screen. */
    public void open(String text) {
        if (screen.getValue() != null && String.valueOf(text).equals(opened)) return;
        opened = String.valueOf(text);
        error.setValue(null);
        try {
            link = AccountUrl.parse(text);
        } catch (IllegalArgumentException e) {
            link = null;
            screen.setValue(new Screen(Stage.INVALID, null, UiText.res(R.string.setup_link_invalid, e.getMessage()), null, null));
            return;
        }
        ServerConfig hub = link.hub();
        if (hub == null && repository.server() == null) {
            show(Stage.NO_HUB, UiText.res(R.string.link_no_hub));
        } else if (hub != null && !hub.equals(repository.server())) {
            show(Stage.CONFIRM_HUB, UiText.res(R.string.link_confirm_hub, hub.display()));
        } else {
            load();
        }
    }

    /** The user agreed to use the hub the link names. */
    public void confirmHub() {
        if (link == null || link.hub() == null) return;
        repository.saveServer(link.hub());
        load();
    }

    /** Asks the hub who the link is for. */
    public void load() {
        if (link == null) return;
        AccountUrl current = link;
        if (current.kind() == AccountUrl.Kind.VERIFY) {
            show(Stage.VERIFY, UiText.res(R.string.verify_ask));
            return;
        }
        show(Stage.LOADING, null);
        io.execute(() -> {
            String clientId = null;
            if (current.kind() == AccountUrl.Kind.JOIN) {
                try {
                    SetupStatus s = repository.setupStatus();
                    if (s != null && s.google != null) clientId = s.google.clientId;
                } catch (NexusException ignored) {
                    // Without it there is just no Google button.
                }
            }
            try {
                AccountTokenInfo info = repository.accountLinkInfo(current.kind(), current.token());
                Live.set(screen, new Screen(Stage.FORM, current.kind(), null, info, clientId));
            } catch (NexusException e) {
                if (isGone(e)) Live.set(screen, expired(current.kind()));
                else Live.set(screen, new Screen(Stage.FAILED, current.kind(), Errors.of(e), null, null));
            }
        });
    }

    public void verifyEmail() {
        if (Boolean.TRUE.equals(busy.getValue()) || link == null || link.kind() != AccountUrl.Kind.VERIFY) return;
        AccountUrl current = link;
        attempt(() -> {
            repository.verifyEmail(current.token());
            Live.set(screen, new Screen(Stage.VERIFY_DONE, current.kind(), UiText.res(R.string.verify_done), null, null));
        });
    }

    /** Join: set the password and sign in. Reset: set the new password. */
    public void submit(String password, String confirm) {
        if (Boolean.TRUE.equals(busy.getValue()) || link == null || link.kind() == AccountUrl.Kind.VERIFY) return;
        UiText problem = AccountForm.checkPassword(password, confirm);
        if (problem != null) {
            error.setValue(problem);
            return;
        }
        AccountUrl current = link;
        if (current.kind() == AccountUrl.Kind.JOIN) {
            join(() -> repository.join(current.token(), password));
        } else {
            attempt(() -> {
                repository.completePasswordReset(current.token(), password);
                Live.set(screen, new Screen(Stage.RESET_DONE, current.kind(), UiText.res(R.string.link_reset_done), null, null));
            });
        }
    }

    /** "Continue with Google" was tapped; false while something else is running. */
    public boolean startGoogle() {
        if (Boolean.TRUE.equals(busy.getValue())) return false;
        busy.setValue(true);
        error.setValue(null);
        return true;
    }

    public void googleToken(String idToken) {
        if (link == null) return;
        String token = link.token();
        join(() -> repository.joinWithGoogle(token, idToken));
    }

    public void googleFailed(GoogleIdTokens.Failure failure) {
        busy.setValue(false);
        error.setValue(GoogleMessages.of(failure));
    }

    private interface Action {
        void run() throws NexusException;
    }

    private void join(Action action) {
        attempt(() -> {
            action.run();
            repository.startRealtime();
            Live.set(signedIn, new OneShot<>(true));
        });
    }

    private void attempt(Action action) {
        AccountUrl.Kind kind = link.kind();
        busy.setValue(true);
        error.setValue(null);
        io.execute(() -> {
            try {
                action.run();
            } catch (NexusException e) {
                if (isGone(e)) Live.set(screen, expired(kind));
                else Live.set(error, Errors.of(e));
            } finally {
                Live.set(busy, false);
            }
        });
    }

    private static boolean isGone(NexusException e) {
        return e instanceof NexusApiException api && api.isGone();
    }

    private static Screen expired(AccountUrl.Kind kind) {
        int text = kind == AccountUrl.Kind.JOIN ? R.string.link_join_expired
                : kind == AccountUrl.Kind.VERIFY ? R.string.verify_gone : R.string.link_reset_expired;
        return new Screen(Stage.EXPIRED, kind, UiText.res(text), null, null);
    }

    private void show(Stage stage, UiText message) {
        screen.setValue(new Screen(stage, link.kind(), message, null, null));
    }
}
