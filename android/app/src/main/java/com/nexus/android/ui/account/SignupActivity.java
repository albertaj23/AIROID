package com.nexus.android.ui.account;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.TextView;
import com.nexus.android.MainActivity;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.Secure;

/** Create an account on a hub with open sign-up; with an email address when the hub asks for one. */
public class SignupActivity extends BaseActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Secure.window(getWindow());
        setContentView(R.layout.activity_signup);
        setupToolbar(R.string.signup_title, true);
        SignupViewModel vm = viewModel(SignupViewModel.class);

        ((TextView) findViewById(R.id.server)).setText(getString(R.string.login_server, vm.serverDisplay()));
        TextView username = findViewById(R.id.username);
        TextView password = findViewById(R.id.password);
        TextView confirm = findViewById(R.id.confirm);
        TextView error = findViewById(R.id.error);
        View progress = findViewById(R.id.progress);
        View submit = findViewById(R.id.submit);
        vm.busy().observe(this, b -> {
            progress.setVisibility(Boolean.TRUE.equals(b) ? View.VISIBLE : View.GONE);
            submit.setEnabled(!Boolean.TRUE.equals(b));
        });
        vm.error().observe(this, e -> {
            error.setVisibility(e == null ? View.GONE : View.VISIBLE);
            error.setText(e == null ? "" : e.resolve(this));
        });
        vm.done().observe(this, shot -> {
            if (shot == null || shot.take() == null) return;
            startActivity(new Intent(this, MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
            finish();
        });
        TextView email = findViewById(R.id.signup_email);
        vm.emailRequired().observe(this, required -> {
            boolean yes = Boolean.TRUE.equals(required);
            findViewById(R.id.signup_email_layout).setVisibility(yes ? View.VISIBLE : View.GONE);
            findViewById(R.id.no_email).setVisibility(yes ? View.GONE : View.VISIBLE);
        });
        submit.setOnClickListener(v -> vm.submit(text(username), text(email), text(password), text(confirm)));
        findViewById(R.id.have_account).setOnClickListener(v -> startActivity(new Intent(this, ForgotPasswordActivity.class)));
        vm.load();
    }
}
