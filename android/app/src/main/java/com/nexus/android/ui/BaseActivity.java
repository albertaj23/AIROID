package com.nexus.android.ui;

import com.nexus.core.dto.User;
import com.nexus.core.dto.Access;
import com.nexus.core.dto.NetworkMembership;
import com.nexus.core.NexusException;
import android.view.View;
import android.widget.TextView;
import android.widget.Toast;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.nexus.android.system.GoogleIdTokens;
import com.nexus.android.ui.account.EmailViewModel;
import com.nexus.core.dto.GoogleAccountStatus;
import java.util.function.Consumer;
import androidx.annotation.StringRes;
import androidx.appcompat.app.AppCompatActivity;
import androidx.lifecycle.ViewModel;
import androidx.lifecycle.ViewModelProvider;
import com.google.android.material.appbar.MaterialToolbar;
import com.google.android.material.color.MaterialColors;
import com.nexus.android.AppContainer;
import com.nexus.android.R;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.login.LoginActivity;
import com.nexus.core.ConnectionState;
import java.time.ZoneId;

/** Shared plumbing: ViewModels, the global connection banner (FR-UI-07) and session expiry. */
public abstract class BaseActivity extends AppCompatActivity {
    protected AppContainer container() {
        return AppContainer.from(this);
    }

    protected NexusRepository repository() {
        return container().repository;
    }

    protected <T extends ViewModel> T viewModel(Class<T> type) {
        return new ViewModelProvider(this, container().viewModels).get(type);
    }

    /** What Google's answer is handed to: the ID token and the hub's nonce it carries. */
    protected interface GoogleResult {
        void onToken(String idToken, String nonce);
    }

    /** Asks the hub for a nonce, then the phone for a Google ID token carrying it. */
    protected void askGoogle(String clientId, GoogleResult result, Consumer<GoogleIdTokens.Failure> failed) {
        AppContainer container = container();
        container.io.execute(() -> {
            String nonce;
            try {
                nonce = container.repository.googleNonce();
            } catch (NexusException e) {
                runOnUiThread(() -> failed.accept(GoogleIdTokens.Failure.HUB_UNREACHABLE));
                return;
            }
            runOnUiThread(() -> {
                if (isDestroyed()) {
                    failed.accept(GoogleIdTokens.Failure.CANCELLED); // the screen went: free its buttons
                    return;
                }
                container.google.request(this, clientId, nonce, new GoogleIdTokens.Callback() {
                    @Override
                    public void onToken(String idToken) {
                        result.onToken(idToken, nonce);
                    }

                    @Override
                    public void onFailure(GoogleIdTokens.Failure failure) {
                        failed.accept(failure);
                    }
                });
            });
        });
    }

    private boolean showsEmailBanner;

    /**
     * "Confirm your email" while an address waits for its link (ADR-0019). It blocks nothing; the
     * layout includes {@code view_email_banner}.
     */
    protected void bindEmailBanner() {
        showsEmailBanner = true;
        View banner = findViewById(R.id.email_banner);
        TextView text = findViewById(R.id.email_banner_text);
        EmailViewModel vm = viewModel(EmailViewModel.class);
        repository().user().observe(this, u -> {
            String pending = u == null ? null : u.pendingEmail;
            banner.setVisibility(pending == null ? View.GONE : View.VISIBLE);
            if (pending != null) text.setText(getString(R.string.email_banner, pending));
        });
        vm.message().observe(this, shot -> {
            UiText m = shot == null ? null : shot.take();
            if (m != null) Toast.makeText(this, m.resolve(this), Toast.LENGTH_LONG).show();
        });
        findViewById(R.id.email_resend).setOnClickListener(v -> vm.resend());
        findViewById(R.id.email_change).setOnClickListener(v -> changeEmail());
    }

    /** New address and current password; the hub mails the link there. */
    protected void changeEmail() {
        EmailViewModel vm = viewModel(EmailViewModel.class);
        GoogleAccountStatus google = repository().google().getValue();
        if (google != null && Boolean.FALSE.equals(google.hasPassword)) {
            new MaterialAlertDialogBuilder(this)
                    .setTitle(R.string.email_change)
                    .setMessage(R.string.email_needs_password)
                    .setPositiveButton(R.string.link_close, null)
                    .show();
            return;
        }
        View form = getLayoutInflater().inflate(R.layout.dialog_email, null);
        TextView email = form.findViewById(R.id.new_email);
        TextView password = form.findViewById(R.id.current);
        Secure.show(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.email_change)
                .setView(form)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.email_send_link, (d, w) -> vm.change(text(email), text(password))));
    }

    /** The link is often opened elsewhere: ask again on coming back. */
    @Override
    protected void onRestart() {
        super.onRestart();
        if (!showsEmailBanner) return;
        User user = repository().user().getValue();
        if (user == null || user.pendingEmail == null) return;
        container().io.execute(() -> {
            try {
                repository().refreshMe();
            } catch (NexusException ignored) {
                // Offline: the banner stays until the next look.
            }
        });
    }

    /** Installs the layout's MaterialToolbar as the action bar. */
    protected void setupToolbar(@StringRes int title, boolean up) {
        MaterialToolbar toolbar = findViewById(R.id.toolbar);
        setSupportActionBar(toolbar);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setTitle(title);
            getSupportActionBar().setDisplayHomeAsUpEnabled(up);
        }
        if (up) toolbar.setNavigationOnClickListener(v -> finish());
    }

    /** The hub's owner: accounts, hub codes and the hub itself. Not a right over any network. */
    protected boolean isHubOwner() {
        User user = repository().user().getValue();
        return user != null && "admin".equals(user.role);
    }

    /** This account's membership of a network, or null. */
    protected NetworkMembership membership(String networkId) {
        Access access = repository().access().getValue();
        if (access == null || access.networks == null) return null;
        for (NetworkMembership m : access.networks) if (m.id.equals(networkId)) return m;
        return null;
    }

    /**
     * Whether to show management controls for things of this network (ADR-0016): its active admins
     * only, false until the role is known. Hubs without networks (no memberships in the answer)
     * keep the one admin role of ADR-0015. The hub enforces it either way.
     */
    protected boolean canManage(String networkId) {
        Access access = repository().access().getValue();
        if (access != null && access.networks != null) {
            NetworkMembership m = membership(networkId);
            return m != null && "admin".equals(m.role) && "active".equals(m.status);
        }
        return access != null ? access.admin : isHubOwner();
    }

    /** {@link #canManage(String)} for the chosen network. */
    protected boolean canManage() {
        return canManage(repository().selectedNetwork().getValue());
    }

    /** True once the hub has said this account does not administer the chosen network. */
    protected boolean isMember() {
        return !canManage() && (repository().access().getValue() != null || repository().user().getValue() != null);
    }

    /**
     * For screens showing one network's data: closes when that network is no longer the chosen one
     * (removed, left, deleted), so none of it stays on screen. With {@code adminScreen} it also
     * closes when the account stops administering it.
     */
    protected void bindToNetwork(boolean adminScreen) {
        NexusRepository repository = repository();
        String[] bound = {repository.selectedNetwork().getValue()};
        boolean[] managed = {false};
        Runnable check = () -> {
            if (isFinishing()) return;
            String now = repository.selectedNetwork().getValue();
            if (bound[0] == null) bound[0] = now;
            if (bound[0] == null) return;
            if (!bound[0].equals(now)) finish();
            else if (canManage(bound[0])) managed[0] = true;
            else if (adminScreen && managed[0]) finish();
        };
        repository.selectedNetwork().observe(this, n -> check.run());
        repository.access().observe(this, a -> check.run());
        check.run();
    }

    /** Runs {@code apply} now and whenever the role or access changes; asks the hub if unknown. */
    protected void observeAccess(Runnable apply) {
        NexusRepository repository = repository();
        repository.access().observe(this, a -> apply.run());
        repository.user().observe(this, u -> apply.run());
        repository.selectedNetwork().observe(this, n -> apply.run());
        apply.run();
        if (repository.access().getValue() == null) {
            container().io.execute(() -> {
                try {
                    repository.refreshMe();
                } catch (NexusException ignored) {
                    // Offline or signed out: the banner and the 401 handling already say so.
                }
            });
        }
    }

    /** Text of an input field, never null. */
    protected static String text(TextView field) {
        return field.getText() == null ? "" : field.getText().toString();
    }

    /**
     * Binds the sync indicator (ADR-0008) and Resync now; an ended session returns to sign-in with
     * the hub's reason. Subclasses can react to staleness in {@link #onSyncBanner(SyncBanner)}.
     */
    protected void bindConnectionBanner() {
        View container = findViewById(R.id.sync_banner);
        TextView banner = findViewById(R.id.connection_banner);
        View resync = findViewById(R.id.resync_now);
        resync.setOnClickListener(v -> repository().resyncNow());
        repository().serverStatus().observe(this, status -> renderBanner(container, banner, resync));
        repository().sync().observe(this, status -> renderBanner(container, banner, resync));
        repository().connection().observe(this, state -> {
            if (state == ConnectionState.UNAUTHENTICATED) {
                String reason = repository().signOutReason();
                repository().clearSession();
                openLoginSignedOut(reason);
            }
        });
    }

    private void renderBanner(View container, TextView banner, View resync) {
        SyncBanner model = SyncBanner.of(repository().sync().getValue(), repository().serverStatus().getValue(), ZoneId.systemDefault());
        String text = model.text.resolve(this);
        if (model.detail != null) text += "\n" + model.detail.resolve(this);
        container.setVisibility(View.VISIBLE);
        banner.setText(text);
        resync.setVisibility(model.resyncAction ? View.VISIBLE : View.GONE);
        int bg = MaterialColors.getColor(container, model.error
                ? com.google.android.material.R.attr.colorErrorContainer
                : com.google.android.material.R.attr.colorSecondaryContainer);
        int fg = MaterialColors.getColor(container, model.error
                ? com.google.android.material.R.attr.colorOnErrorContainer
                : com.google.android.material.R.attr.colorOnSecondaryContainer);
        container.setBackgroundColor(bg);
        banner.setTextColor(fg);
        onSyncBanner(model);
    }

    /** Called whenever the sync indicator changes (e.g. to dim stale data). */
    protected void onSyncBanner(SyncBanner banner) {}

    /** Back to sign-in after the user signed out. */
    protected void openLogin() {
        startActivity(LoginActivity.intent(this, false, null));
        finish();
    }

    /** Back to sign-in because the hub ended the session; {@code reason} (may be null) is shown there. */
    protected void openLoginSignedOut(String reason) {
        startActivity(LoginActivity.intent(this, true, reason));
        finish();
    }
}
