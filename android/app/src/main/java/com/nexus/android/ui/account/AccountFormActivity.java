package com.nexus.android.ui.account;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.TextView;
import androidx.annotation.StringRes;
import com.google.android.material.button.MaterialButton;
import com.google.android.material.textfield.TextInputLayout;
import com.nexus.android.MainActivity;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.Secure;

/** The form of first-run setup (layout {@code activity_account_form}). */
abstract class AccountFormActivity extends BaseActivity {
    protected AccountFormViewModel vm;
    protected MaterialButton secondary;
    protected TextInputLayout codeLayout;

    @StringRes
    protected abstract int titleRes();

    @StringRes
    protected abstract int introRes();

    @StringRes
    protected abstract int codeHintRes();

    @StringRes
    protected abstract int codeHelpRes();

    @StringRes
    protected abstract int submitRes();

    /** Wires the secondary button (sign in instead, change hub, back). */
    protected abstract void bindSecondary();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Secure.window(getWindow());
        setContentView(R.layout.activity_account_form);
        setupToolbar(titleRes(), false);
        vm = viewModel(AccountFormViewModel.class);

        ((TextView) findViewById(R.id.intro)).setText(introRes());
        ((TextView) findViewById(R.id.server)).setText(getString(R.string.login_server, vm.serverDisplay()));
        codeLayout = findViewById(R.id.code_layout);
        codeLayout.setHint(codeHintRes());
        codeLayout.setHelperText(getString(codeHelpRes()));
        TextView code = findViewById(R.id.code);
        TextView username = findViewById(R.id.username);
        TextView password = findViewById(R.id.password);
        TextView confirm = findViewById(R.id.confirm);
        TextView error = findViewById(R.id.error);
        View progress = findViewById(R.id.progress);
        MaterialButton submit = findViewById(R.id.submit);
        submit.setText(submitRes());
        secondary = findViewById(R.id.secondary);

        vm.busy().observe(this, busy -> {
            progress.setVisibility(Boolean.TRUE.equals(busy) ? View.VISIBLE : View.GONE);
            submit.setEnabled(!Boolean.TRUE.equals(busy));
        });
        vm.error().observe(this, e -> {
            error.setVisibility(e == null ? View.GONE : View.VISIBLE);
            error.setText(e == null ? "" : e.resolve(this));
        });
        vm.codeRequired().observe(this, required ->
                codeLayout.setVisibility(Boolean.FALSE.equals(required) ? View.GONE : View.VISIBLE));
        vm.done().observe(this, shot -> {
            if (shot == null || shot.take() == null) return;
            startActivity(new Intent(this, MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
            finish();
        });
        submit.setOnClickListener(v -> vm.submit(text(code), text(username), text(password), text(confirm)));
        bindSecondary();
        vm.checkStatus();
    }
}
