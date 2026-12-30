package com.nexus.android.ui.login;

import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.TextView;
import com.nexus.android.MainActivity;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.account.FirstRunSetupActivity;
import com.nexus.android.ui.account.AccountLinkActivity;
import com.nexus.android.ui.account.SignupActivity;
import com.nexus.android.ui.account.ChooseUsernameActivity;
import com.nexus.android.ui.account.ForgotPasswordActivity;
import com.nexus.android.ui.Secure;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.nexus.core.ServerConfig;
import com.nexus.core.dto.GoogleSignupOffer;
import com.nexus.android.ui.setup.ServerSetupActivity;

/**
 * Sign in against the configured hub; on success opens the device list. A hub with no account
 * yet goes to first-run setup (ADR-0008); "Continue with Google" shows when
 * the hub has it configured, and invitation or reset links can be pasted (ADR-0014).
 * When the hub ended the session (4001 / 401) the reason is shown above the form.
 */
public class LoginActivity extends BaseActivity {
    /** True when the hub ended the session (not a sign-out by the user). */
    public static final String EXTRA_SIGNED_OUT = "com.nexus.android.extra.SIGNED_OUT";
    /** The hub's reason (close reason or error message); optional. */
    public static final String EXTRA_REASON = "com.nexus.android.extra.REASON";

    public static Intent intent(Context context, boolean signedOut, String reason) {
        Intent i = new Intent(context, LoginActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        if (signedOut) i.putExtra(EXTRA_SIGNED_OUT, true);
        if (reason != null && !reason.isBlank()) i.putExtra(EXTRA_REASON, reason);
        return i;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (repository().server() == null) {
            startActivity(new Intent(this, ServerSetupActivity.class));
            finish();
            return;
        }
        String pending = container().pendingLink;
        if (pending != null) {
            // The link was opened before a hub was configured; carry on with it now.
            container().pendingLink = null;
            startActivity(AccountLinkActivity.intent(this, pending));
        }
        Secure.window(getWindow());
        setContentView(R.layout.activity_login);
        setupToolbar(R.string.login_title, false);
        LoginViewModel vm = viewModel(LoginViewModel.class);

        TextView notice = findViewById(R.id.notice);
        if (getIntent().getBooleanExtra(EXTRA_SIGNED_OUT, false)) {
            String reason = getIntent().getStringExtra(EXTRA_REASON);
            notice.setText(reason == null ? getString(R.string.login_signed_out) : getString(R.string.login_signed_out_reason, reason));
            notice.setVisibility(View.VISIBLE);
        }
        TextView server = findViewById(R.id.server);
        server.setText(getString(R.string.login_server, vm.serverDisplay()));
        TextView username = findViewById(R.id.username);
        TextView password = findViewById(R.id.password);
        TextView error = findViewById(R.id.error);
        View progress = findViewById(R.id.progress);
        View login = findViewById(R.id.login);

        vm.busy().observe(this, busy -> {
            progress.setVisibility(Boolean.TRUE.equals(busy) ? View.VISIBLE : View.GONE);
            login.setEnabled(!Boolean.TRUE.equals(busy));
        });
        vm.error().observe(this, e -> {
            error.setVisibility(e == null ? View.GONE : View.VISIBLE);
            error.setText(e == null ? "" : e.resolve(this));
        });
        vm.loggedIn().observe(this, shot -> {
            if (shot == null || shot.take() == null) return;
            startActivity(new Intent(this, MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
            finish();
        });
        vm.needsSetup().observe(this, shot -> {
            if (shot == null || shot.take() == null) return;
            startActivity(new Intent(this, FirstRunSetupActivity.class));
            finish();
        });
        login.setOnClickListener(v -> vm.login(text(username), text(password)));
        View google = findViewById(R.id.google);
        vm.googleClientId().observe(this, id -> google.setVisibility(id == null ? View.GONE : View.VISIBLE));
        vm.busy().observe(this, busy -> google.setEnabled(!Boolean.TRUE.equals(busy)));
        google.setOnClickListener(v -> {
            String clientId = vm.googleClientId().getValue();
            if (clientId == null || !vm.startGoogle()) return;
            askGoogle(clientId, vm::googleToken, vm::googleFailed);
        });
        vm.chooseUsername().observe(this, shot -> {
            GoogleSignupOffer offer = shot == null ? null : shot.take();
            if (offer == null) return;
            container().googleSignup = offer;
            startActivity(new Intent(this, ChooseUsernameActivity.class));
        });
        View signup = findViewById(R.id.signup);
        View inviteOnly = findViewById(R.id.invite_only);
        vm.signupOpen().observe(this, open -> {
            boolean yes = Boolean.TRUE.equals(open);
            signup.setVisibility(yes ? View.VISIBLE : View.GONE);
            inviteOnly.setVisibility(yes ? View.GONE : View.VISIBLE);
        });
        signup.setOnClickListener(v -> startActivity(new Intent(this, SignupActivity.class)));
        findViewById(R.id.use_link).setOnClickListener(v -> pasteLink());
        findViewById(R.id.forgot).setOnClickListener(v -> startActivity(new Intent(this, ForgotPasswordActivity.class)));
        bindHubChoice(server);
        vm.checkSetup();
    }

    /**
     * A build with an online hub opens straight to sign-in and keeps other hubs under "Advanced";
     * one without shows the hub and "Change hub" as before.
     */
    private void bindHubChoice(TextView server) {
        View change = findViewById(R.id.change_server);
        View advanced = findViewById(R.id.advanced);
        View ownHub = findViewById(R.id.own_hub);
        View useOnline = findViewById(R.id.online_hub);
        ServerConfig online = container().onlineHub;
        boolean onOnline = online != null && online.equals(repository().server());
        server.setVisibility(onOnline ? View.GONE : View.VISIBLE);
        change.setVisibility(online == null ? View.VISIBLE : View.GONE);
        advanced.setVisibility(online == null ? View.GONE : View.VISIBLE);
        change.setOnClickListener(v -> {
            startActivity(new Intent(this, ServerSetupActivity.class));
            finish();
        });
        advanced.setOnClickListener(v -> {
            int show = ownHub.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE;
            ownHub.setVisibility(show);
            useOnline.setVisibility(onOnline ? View.GONE : show);
        });
        // Not finished: Back returns to the sign-in that was there.
        ownHub.setOnClickListener(v -> startActivity(new Intent(this, ServerSetupActivity.class)));
        useOnline.setOnClickListener(v -> {
            repository().saveServer(online);
            startActivity(intent(this, false, null));
        });
    }

    /**
     * Emailed links open in the browser on many phones (a home hub's address is not a verified app
     * link), so the link can also be pasted here.
     */
    private void pasteLink() {
        View form = getLayoutInflater().inflate(R.layout.dialog_paste_link, null);
        TextView input = form.findViewById(R.id.link_input);
        new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.login_use_link)
                .setView(form)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.login_link_open,
                        (d, w) -> startActivity(AccountLinkActivity.intent(this, text(input).trim())))
                .show();
    }
}
