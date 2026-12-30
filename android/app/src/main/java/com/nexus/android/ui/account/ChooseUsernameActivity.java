package com.nexus.android.ui.account;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.TextView;
import com.nexus.android.MainActivity;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.Secure;
import com.nexus.android.ui.login.LoginActivity;
import com.nexus.core.dto.GoogleSignupOffer;

/** "Choose your username" after Google vouched for someone who has no account yet. */
public class ChooseUsernameActivity extends BaseActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Secure.window(getWindow());
        setContentView(R.layout.activity_choose_username);
        setupToolbar(R.string.google_signup_title, true);
        ChooseUsernameViewModel vm = viewModel(ChooseUsernameViewModel.class);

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
        vm.expired().observe(this, gone -> {
            boolean yes = Boolean.TRUE.equals(gone);
            findViewById(R.id.form).setVisibility(yes ? View.GONE : View.VISIBLE);
            findViewById(R.id.expired).setVisibility(yes ? View.VISIBLE : View.GONE);
            if (yes) container().googleSignup = null;
        });
        vm.done().observe(this, shot -> {
            if (shot == null || shot.take() == null) return;
            container().googleSignup = null;
            startActivity(new Intent(this, MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
            finish();
        });
        GoogleSignupOffer offer = vm.open(container().googleSignup);
        if (offer != null) {
            ((TextView) findViewById(R.id.who)).setText(getString(R.string.google_signup_confirmed, offer.email));
            if (savedInstanceState == null) username.setText(offer.suggestedUsername);
        }
        submit.setOnClickListener(v -> vm.submit(text(username), text(password), text(confirm)));
        findViewById(R.id.back).setOnClickListener(v -> {
            startActivity(LoginActivity.intent(this, false, null));
            finish();
        });
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (isFinishing()) container().googleSignup = null;
    }
}
