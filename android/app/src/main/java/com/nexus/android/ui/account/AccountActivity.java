package com.nexus.android.ui.account;

import com.nexus.core.dto.GoogleAccountStatus;
import com.nexus.android.ui.admin.UserGroupsActivity;
import android.content.Intent;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.widget.TextView;
import android.widget.Toast;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.Secure;
import com.nexus.android.ui.network.HubCodesActivity;
import com.nexus.android.ui.Times;
import com.nexus.android.ui.TwoLineAdapter;
import com.nexus.android.ui.UiText;
import com.nexus.android.ui.admin.UsersActivity;
import com.nexus.core.dto.SessionSummary;
import com.nexus.core.dto.User;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;

/** Account (ADR-0008): role, change password, sessions with "this phone", sign out one / others / me. */
public class AccountActivity extends BaseActivity {
    private AccountViewModel vm;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Secure.window(getWindow());
        setContentView(R.layout.activity_account);
        setupToolbar(R.string.account_title, true);
        bindConnectionBanner();
        vm = viewModel(AccountViewModel.class);

        TextView user = findViewById(R.id.user);
        View users = findViewById(R.id.users);
        vm.user().observe(this, u -> {
            boolean admin = u != null && "admin".equals(u.role);
            user.setText(u == null ? "" : getString(R.string.account_user, u.username, roleLabel(this, u.role)));
            // Admin-only UI is shown only to admins; the hub still answers 403 to anyone else.
            users.setVisibility(admin ? View.VISIBLE : View.GONE);
            findViewById(R.id.hub_codes).setVisibility(admin ? View.VISIBLE : View.GONE);
        });

        RecyclerView list = findViewById(R.id.sessions);
        list.setLayoutManager(new LinearLayoutManager(this));
        TwoLineAdapter adapter = new TwoLineAdapter(item -> confirmRevoke((SessionSummary) item.payload));
        list.setAdapter(adapter);
        ZoneId zone = ZoneId.systemDefault();
        vm.sessions().observe(this, sessions -> {
            List<TwoLineAdapter.Item> items = new ArrayList<>();
            for (SessionSummary s : sessions) {
                items.add(new TwoLineAdapter.Item(s.id, sessionTitle(s),
                        getString(R.string.account_session_times, Times.dateTime(s.createdAt, zone), Times.dateTime(s.lastSeenAt, zone)), s));
            }
            adapter.submitList(items);
        });

        SwipeRefreshLayout swipe = findViewById(R.id.swipe_refresh);
        swipe.setOnRefreshListener(vm::load);
        vm.busy().observe(this, b -> swipe.setRefreshing(Boolean.TRUE.equals(b)));
        TextView error = findViewById(R.id.error);
        vm.error().observe(this, e -> {
            error.setVisibility(e == null ? View.GONE : View.VISIBLE);
            error.setText(e == null ? "" : e.resolve(this));
        });
        vm.message().observe(this, shot -> {
            UiText m = shot == null ? null : shot.take();
            if (m != null) Toast.makeText(this, m.resolve(this), Toast.LENGTH_LONG).show();
        });
        vm.signedOut().observe(this, shot -> {
            if (shot != null && shot.take() != null) openLogin();
        });

        View userGroups = findViewById(R.id.user_groups);
        userGroups.setOnClickListener(v -> startActivity(new Intent(this, UserGroupsActivity.class)));
        observeAccess(() -> userGroups.setVisibility(canManage() ? View.VISIBLE : View.GONE));
        vm.google().observe(this, g -> renderGoogle());
        vm.googleClientId().observe(this, id -> renderGoogle());
        findViewById(R.id.google_link).setOnClickListener(v -> linkGoogle());
        findViewById(R.id.google_unlink).setOnClickListener(v -> new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.google_unlink)
                .setMessage(R.string.google_unlink_confirm)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.google_unlink, (d, w) -> vm.unlinkGoogle())
                .show());
        findViewById(R.id.change_password).setOnClickListener(v -> changePassword());
        users.setOnClickListener(v -> startActivity(new Intent(this, UsersActivity.class)));
        findViewById(R.id.hub_codes).setOnClickListener(v -> startActivity(new Intent(this, HubCodesActivity.class)));
        findViewById(R.id.sign_out_others).setOnClickListener(v -> new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.account_sign_out_others)
                .setMessage(R.string.account_sign_out_others_confirm)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.account_sign_out_others, (d, w) -> vm.revokeOthers())
                .show());
        findViewById(R.id.sign_out).setOnClickListener(v -> vm.signOut());
        TextView email = findViewById(R.id.email);
        TextView emailNote = findViewById(R.id.email_note);
        View emailSet = findViewById(R.id.email_set);
        Runnable renderEmail = () -> {
            User u = vm.user().getValue();
            boolean canSend = Boolean.TRUE.equals(vm.canSendMail().getValue());
            String confirmed = u == null ? null : u.email;
            String pending = u == null ? null : u.pendingEmail;
            StringBuilder lines = new StringBuilder(
                    confirmed == null ? getString(R.string.account_email_none) : getString(R.string.account_email, confirmed));
            if (pending != null) lines.append('\n').append(getString(R.string.account_email_pending, pending));
            email.setText(lines.toString());
            emailNote.setVisibility(vm.canSendMail().getValue() != null && !canSend ? View.VISIBLE : View.GONE);
            emailSet.setVisibility(canSend ? View.VISIBLE : View.GONE);
            ((TextView) emailSet).setText(confirmed == null && pending == null ? R.string.email_add : R.string.email_change);
        };
        vm.user().observe(this, u -> renderEmail.run());
        vm.canSendMail().observe(this, c -> renderEmail.run());
        emailSet.setOnClickListener(v -> changeEmail());
        bindEmailBanner();
        findViewById(R.id.delete_account).setOnClickListener(v -> deleteAccount());
        vm.load();
    }

    /** Says what goes, then asks for the password; an account without one chooses Google again. */
    private void deleteAccount() {
        GoogleAccountStatus g = vm.google().getValue();
        boolean googleOnly = g != null && Boolean.FALSE.equals(g.hasPassword);
        String clientId = vm.googleClientId().getValue();
        View form = getLayoutInflater().inflate(R.layout.dialog_delete_account, null);
        TextView current = form.findViewById(R.id.current);
        form.findViewById(R.id.password_layout).setVisibility(googleOnly ? View.GONE : View.VISIBLE);
        MaterialAlertDialogBuilder dialog = new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.delete_title)
                .setView(form)
                .setNegativeButton(R.string.cancel, null);
        if (!googleOnly) {
            dialog.setPositiveButton(R.string.delete_confirm, (d, w) -> vm.deleteWithPassword(text(current)));
        } else if (hasText(clientId)) {
            dialog.setPositiveButton(R.string.delete_with_google, (d, w) ->
                    askGoogle(clientId, (idToken, nonce) -> vm.deleteWithGoogle(idToken), vm::googleFailed));
        } else {
            ((TextView) form.findViewById(R.id.delete_body)).setText(R.string.delete_needs_password_first);
        }
        Secure.show(dialog);
    }

    private void renderGoogle() {
        GoogleAccountStatus g = vm.google().getValue();
        boolean configured = g != null && Boolean.TRUE.equals(g.configured);
        boolean linked = g != null && Boolean.TRUE.equals(g.linked);
        boolean canLink = configured && !linked && hasText(vm.googleClientId().getValue());
        findViewById(R.id.google_link).setVisibility(canLink ? View.VISIBLE : View.GONE);
        findViewById(R.id.google_unlink).setVisibility(linked ? View.VISIBLE : View.GONE);
        TextView note = findViewById(R.id.google_note);
        if (linked && hasText(g.email)) note.setText(getString(R.string.google_is_linked_to, g.email));
        else note.setText(linked ? R.string.google_is_linked : R.string.google_link_on_web);
        note.setVisibility(linked || (configured && !canLink) ? View.VISIBLE : View.GONE);
    }

    private static boolean hasText(String s) {
        return s != null && !s.isEmpty();
    }

    /** R-1 (threat model): an account with a password confirms it before choosing a Google account. */
    private void linkGoogle() {
        String clientId = vm.googleClientId().getValue();
        if (clientId == null) return;
        GoogleAccountStatus g = vm.google().getValue();
        if (g != null && Boolean.FALSE.equals(g.hasPassword)) {
            chooseGoogle(clientId, null);
            return;
        }
        View form = LayoutInflater.from(this).inflate(R.layout.dialog_current_password, null);
        TextView current = form.findViewById(R.id.current);
        Secure.show(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.google_link)
                .setView(form)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.google_link_continue, (d, w) -> {
                    String password = text(current);
                    if (!password.isEmpty()) chooseGoogle(clientId, password);
                }));
    }

    private void chooseGoogle(String clientId, String currentPassword) {
        askGoogle(clientId, (idToken, nonce) -> vm.linkGoogle(idToken, currentPassword), vm::googleFailed);
    }

    public static String roleLabel(android.content.Context c, String role) {
        if ("admin".equals(role)) return c.getString(R.string.role_admin);
        if ("member".equals(role)) return c.getString(R.string.role_member);
        return role == null ? "" : role;
    }

    private String sessionTitle(SessionSummary s) {
        String kind = getString("android".equals(s.clientType) ? R.string.account_session_android : R.string.account_session_web);
        return Boolean.TRUE.equals(s.current) ? getString(R.string.account_session_this, kind) : kind;
    }

    private void confirmRevoke(SessionSummary s) {
        String message = Boolean.TRUE.equals(s.current)
                ? getString(R.string.account_this_session_message)
                : getString(R.string.account_session_revoke_message, sessionTitle(s), Times.dateTime(s.createdAt, ZoneId.systemDefault()));
        new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.account_session_revoke_title)
                .setMessage(message)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.account_sign_out, (d, w) -> vm.revoke(s))
                .show();
    }

    private void changePassword() {
        View form = LayoutInflater.from(this).inflate(R.layout.dialog_password, null);
        TextView current = form.findViewById(R.id.current);
        TextView next = form.findViewById(R.id.new_password);
        TextView confirm = form.findViewById(R.id.confirm);
        Secure.show(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.account_change_password)
                .setView(form)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.save, (d, w) -> vm.changePassword(text(current), text(next), text(confirm))));
    }
}
