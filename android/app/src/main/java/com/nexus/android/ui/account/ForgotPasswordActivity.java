package com.nexus.android.ui.account;

import android.os.Bundle;
import android.view.View;
import android.widget.TextView;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.login.LoginActivity;

/** Ask the hub to mail a reset link; a hub that cannot send mail says so. */
public class ForgotPasswordActivity extends BaseActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_forgot_password);
        setupToolbar(R.string.forgot_title, true);
        ForgotPasswordViewModel vm = viewModel(ForgotPasswordViewModel.class);

        TextView identifier = findViewById(R.id.identifier);
        TextView message = findViewById(R.id.message);
        TextView error = findViewById(R.id.error);
        View progress = findViewById(R.id.progress);
        View form = findViewById(R.id.form);
        View submit = findViewById(R.id.submit);
        View retry = findViewById(R.id.retry);
        vm.stage().observe(this, stage -> {
            boolean sent = stage == ForgotPasswordViewModel.Stage.SENT;
            boolean noMail = stage == ForgotPasswordViewModel.Stage.NO_MAIL;
            form.setVisibility(stage == ForgotPasswordViewModel.Stage.FORM ? View.VISIBLE : View.GONE);
            retry.setVisibility(stage == ForgotPasswordViewModel.Stage.FAILED ? View.VISIBLE : View.GONE);
            message.setVisibility(sent || noMail ? View.VISIBLE : View.GONE);
            if (sent) message.setText(getString(R.string.forgot_sent) + "\n\n" + getString(R.string.forgot_sent_detail));
            else if (noMail) message.setText(R.string.forgot_no_mail);
            progress.setVisibility(stage == ForgotPasswordViewModel.Stage.LOADING ? View.VISIBLE : View.GONE);
        });
        vm.busy().observe(this, busy -> {
            submit.setEnabled(!Boolean.TRUE.equals(busy));
            if (vm.stage().getValue() == ForgotPasswordViewModel.Stage.FORM) {
                progress.setVisibility(Boolean.TRUE.equals(busy) ? View.VISIBLE : View.GONE);
            }
        });
        vm.error().observe(this, e -> {
            error.setVisibility(e == null ? View.GONE : View.VISIBLE);
            error.setText(e == null ? "" : e.resolve(this));
        });
        submit.setOnClickListener(v -> vm.send(text(identifier)));
        retry.setOnClickListener(v -> vm.load());
        findViewById(R.id.back).setOnClickListener(v -> {
            startActivity(LoginActivity.intent(this, false, null));
            finish();
        });
        vm.load();
    }
}
