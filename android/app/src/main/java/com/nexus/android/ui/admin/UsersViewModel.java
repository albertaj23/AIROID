package com.nexus.android.ui.admin;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.R;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.OneShot;
import com.nexus.android.ui.UiText;
import com.nexus.android.ui.account.AccountForm;
import com.nexus.core.NexusException;
import com.nexus.core.dto.AccountLink;
import com.nexus.core.dto.User;
import com.nexus.core.dto.UserList;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executor;

/**
 * Admin › Users (ADR-0008, ADR-0014): invite by email, resend or revoke, disable or enable, send a
 * password reset, change role and delete. The hub enforces every rule (last admin, own account,
 * taken username or email, admin only); this screen shows its message.
 */
public final class UsersViewModel extends ViewModel {
    /** A link the admin has to hand over because the hub sends no mail. Shown once. */
    public static final class ShareLink {
        public final String username;
        public final String link;
        public final String expiresAt;

        ShareLink(String username, String link, String expiresAt) {
            this.username = username;
            this.link = link;
            this.expiresAt = expiresAt;
        }
    }

    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<List<User>> users = new MutableLiveData<>(new ArrayList<>());
    private final MutableLiveData<Boolean> mailOff = new MutableLiveData<>(false);
    private final MutableLiveData<Boolean> busy = new MutableLiveData<>(false);
    private final MutableLiveData<UiText> error = new MutableLiveData<>();
    private final MutableLiveData<OneShot<UiText>> message = new MutableLiveData<>();
    private final MutableLiveData<OneShot<ShareLink>> shareLink = new MutableLiveData<>();

    public UsersViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<List<User>> users() {
        return users;
    }

    /** True when the hub has no mail transport. */
    public LiveData<Boolean> mailOff() {
        return mailOff;
    }

    public LiveData<User> me() {
        return repository.user();
    }

    public LiveData<Boolean> busy() {
        return busy;
    }

    /** Shown on the screen (e.g. a member who reached it gets the hub's 403 message). */
    public LiveData<UiText> error() {
        return error;
    }

    public LiveData<OneShot<UiText>> message() {
        return message;
    }

    public LiveData<OneShot<ShareLink>> shareLink() {
        return shareLink;
    }

    public void load() {
        run(() -> {
            if (repository.user().getValue() == null) repository.refreshMe();
            reload();
            return null;
        }, true);
    }

    public boolean invite(String username, String email, String role) {
        if (username == null || username.trim().isEmpty() || email == null || email.trim().isEmpty()) {
            message.setValue(new OneShot<>(UiText.res(R.string.account_fields_missing)));
            return false;
        }
        String name = username.trim();
        run(() -> {
            User u = repository.inviteUser(name, email.trim(), role);
            boolean manual = share(name, u == null ? null : u.invitation);
            reload();
            return manual ? null : UiText.res(R.string.users_invited, name);
        }, false);
        return true;
    }

    public void resend(User user) {
        run(() -> {
            User u = repository.resendInvitation(user.id);
            boolean manual = share(user.username, u == null ? null : u.invitation);
            reload();
            return manual ? null : UiText.res(R.string.users_invite_resent, user.username);
        }, false);
    }

    public void revokeInvitation(User user) {
        run(() -> {
            repository.revokeInvitation(user.id);
            reload();
            return UiText.res(R.string.users_invite_revoked, user.username);
        }, false);
    }

    public void disable(User user) {
        run(() -> {
            repository.disableUser(user.id);
            reload();
            return UiText.res(R.string.users_disabled, user.username);
        }, false);
    }

    public void enable(User user) {
        run(() -> {
            repository.enableUser(user.id);
            reload();
            return UiText.res(R.string.users_enabled, user.username);
        }, false);
    }

    public void sendPasswordReset(User user) {
        run(() -> {
            boolean manual = share(user.username, repository.sendPasswordReset(user.id));
            return manual ? null : UiText.res(R.string.users_reset_sent, user.username);
        }, false);
    }

    public void setRole(User user, String role) {
        run(() -> {
            User u = repository.setUserRole(user.id, role);
            reload();
            if (isMe(user)) repository.refreshMe(); // my own role changed: admin menus follow
            return UiText.res(R.string.users_role_changed, user.username, u == null ? role : u.role);
        }, false);
    }

    /** An older account without an email address. */
    public boolean addEmail(User user, String email) {
        if (email == null || email.trim().isEmpty()) {
            message.setValue(new OneShot<>(UiText.res(R.string.account_fields_missing)));
            return false;
        }
        run(() -> {
            repository.setUserEmail(user.id, email.trim());
            reload();
            return UiText.res(R.string.users_email_saved, user.username);
        }, false);
        return true;
    }

    public void delete(User user) {
        run(() -> {
            repository.deleteUser(user.id);
            reload();
            return UiText.res(R.string.users_deleted, user.username);
        }, false);
    }

    /** Only for an older account without an email address, which cannot get a reset link. */
    public boolean resetPassword(User user, String password, String confirm) {
        UiText problem = AccountForm.checkPassword(password, confirm);
        if (problem != null) {
            message.setValue(new OneShot<>(problem));
            return false;
        }
        run(() -> {
            repository.resetUserPassword(user.id, password);
            return UiText.res(R.string.users_password_reset, user.username);
        }, false);
        return true;
    }

    public boolean isMe(User user) {
        User me = repository.user().getValue();
        return me != null && me.id != null && me.id.equals(user.id);
    }

    private boolean share(String username, AccountLink link) {
        if (link == null || link.link == null) return false;
        Live.set(shareLink, new OneShot<>(new ShareLink(username, link.link, link.expiresAt)));
        return true;
    }

    private void reload() throws NexusException {
        UserList list = repository.userList();
        Live.set(users, new ArrayList<>(list.items));
        Live.set(mailOff, list.mail != null && "none".equals(list.mail.transport));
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
