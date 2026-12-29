package com.nexus.android.ui.account;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.widget.TextView;
import com.google.android.material.button.MaterialButton;
import com.nexus.android.MainActivity;
import com.nexus.android.R;
import com.nexus.android.system.GoogleIdTokens;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.Secure;
import com.nexus.android.ui.Times;
import com.nexus.android.ui.login.LoginActivity;
import com.nexus.android.ui.setup.ServerSetupActivity;
import com.nexus.core.AccountUrl;
import java.time.ZoneId;

/**
 * Join an invitation or reset a password (ADR-0014): {@code nexus://join?token=…},
 * {@code nexus://reset?token=…} or {@code <hub>/join/<token>}, {@code <hub>/reset/<token>}.
 */
public class AccountLinkActivity extends BaseActivity {
    private AccountLinkViewModel vm;

    public static Intent intent(Context context, String link) {
        return new Intent(context, AccountLinkActivity.class)
                .setAction(Intent.ACTION_VIEW)
                .setData(Uri.parse(link));
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Secure.window(getWindow());
        setContentView(R.layout.activity_account_link);
        setupToolbar(R.string.link_title, false);
        vm = viewModel(AccountLinkViewModel.class);

        TextView password = findViewById(R.id.password);
        TextView confirm = findViewById(R.id.confirm);
        TextView error = findViewById(R.id.error);
        View progress = findViewById(R.id.progress);
        View submit = findViewById(R.id.submit);
        View google = findViewById(R.id.google);

        vm.screen().observe(this, this::render);
        vm.busy().observe(this, busy -> {
            boolean on = Boolean.TRUE.equals(busy);
            progress.setVisibility(on || loading() ? View.VISIBLE : View.GONE);
            submit.setEnabled(!on);
            google.setEnabled(!on);
        });
        vm.error().observe(this, e -> {
            error.setVisibility(e == null ? View.GONE : View.VISIBLE);
            error.setText(e == null ? "" : e.resolve(this));
        });
        vm.signedIn().observe(this, shot -> {
            if (shot == null || shot.take() == null) return;
            startActivity(new Intent(this, MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
            finish();
        });
        submit.setOnClickListener(v -> vm.submit(text(password), text(confirm)));
        google.setOnClickListener(v -> continueWithGoogle());
        findViewById(R.id.close).setOnClickListener(v -> close());
        vm.open(getIntent().getDataString());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        ((TextView) findViewById(R.id.password)).setText("");
        ((TextView) findViewById(R.id.confirm)).setText("");
        vm.open(intent.getDataString());
    }

    private boolean loading() {
        AccountLinkViewModel.Screen s = vm.screen().getValue();
        return s != null && s.stage == AccountLinkViewModel.Stage.LOADING;
    }

    private void render(AccountLinkViewModel.Screen s) {
        boolean reset = s.kind == AccountUrl.Kind.RESET;
        if (s.kind != null && getSupportActionBar() != null) {
            getSupportActionBar().setTitle(reset ? R.string.link_reset_title : R.string.link_join_title);
        }
        findViewById(R.id.progress).setVisibility(s.stage == AccountLinkViewModel.Stage.LOADING ? View.VISIBLE : View.GONE);

        TextView message = findViewById(R.id.message);
        message.setVisibility(s.message == null ? View.GONE : View.VISIBLE);
        message.setText(s.message == null ? "" : s.message.resolve(this));

        boolean form = s.stage == AccountLinkViewModel.Stage.FORM;
        findViewById(R.id.form).setVisibility(form ? View.VISIBLE : View.GONE);
        if (form) {
            ((TextView) findViewById(R.id.who)).setText(getString(reset ? R.string.link_reset_who : R.string.link_join_who,
                    s.info.name, s.info.email, vm.serverDisplay()));
            ((TextView) findViewById(R.id.expiry))
                    .setText(getString(R.string.link_expires, Times.dateTime(s.info.expiresAt, ZoneId.systemDefault())));
            findViewById(R.id.signed_in_notice).setVisibility(!reset && vm.isLoggedIn() ? View.VISIBLE : View.GONE);
            ((MaterialButton) findViewById(R.id.submit)).setText(reset ? R.string.link_reset_submit : R.string.link_join_submit);
            findViewById(R.id.google)
                    .setVisibility(!reset && s.googleClientId != null && !s.googleClientId.isEmpty() ? View.VISIBLE : View.GONE);
        }

        MaterialButton action = findViewById(R.id.action);
        action.setVisibility(View.VISIBLE);
        if (s.stage == AccountLinkViewModel.Stage.CONFIRM_HUB) {
            action.setText(R.string.link_connect);
            action.setOnClickListener(v -> vm.confirmHub());
        } else if (s.stage == AccountLinkViewModel.Stage.NO_HUB) {
            action.setText(R.string.link_connect);
            action.setOnClickListener(v -> {
                container().pendingLink = getIntent().getDataString();
                startActivity(new Intent(this, ServerSetupActivity.class));
                finish();
            });
        } else if (s.stage == AccountLinkViewModel.Stage.FAILED) {
            action.setText(R.string.link_retry);
            action.setOnClickListener(v -> vm.load());
        } else {
            action.setVisibility(View.GONE);
        }
    }

    private void continueWithGoogle() {
        AccountLinkViewModel.Screen s = vm.screen().getValue();
        if (s == null || s.googleClientId == null || !vm.startGoogle()) return;
        container().google.request(this, s.googleClientId, new GoogleIdTokens.Callback() {
            @Override
            public void onToken(String idToken) {
                vm.googleToken(idToken);
            }

            @Override
            public void onFailure(GoogleIdTokens.Failure failure) {
                vm.googleFailed(failure);
            }
        });
    }

    /** Back to where the app belongs: the device list when signed in, else sign-in. */
    private void close() {
        startActivity(new Intent(this, vm.isLoggedIn() ? MainActivity.class : LoginActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
        finish();
    }
}
