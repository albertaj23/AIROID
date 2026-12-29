package com.nexus.android.ui.account;

import android.content.Intent;
import com.nexus.android.R;
import com.nexus.android.ui.login.LoginActivity;
import com.nexus.android.ui.setup.ServerSetupActivity;

/**
 * "Create the admin account" (ADR-0008): shown instead of sign-in while the hub has no account.
 * From a phone the hub always asks for the setup code it printed in its terminal on the Mac.
 */
public class FirstRunSetupActivity extends AccountFormActivity {
    @Override
    protected int titleRes() {
        return R.string.first_run_title;
    }

    @Override
    protected int introRes() {
        return R.string.first_run_intro;
    }

    @Override
    protected int codeHintRes() {
        return R.string.first_run_code;
    }

    @Override
    protected int codeHelpRes() {
        return R.string.first_run_code_help;
    }

    @Override
    protected int submitRes() {
        return R.string.first_run_submit;
    }

    @Override
    protected void bindSecondary() {
        vm.alreadySetUp().observe(this, done -> {
            boolean signIn = Boolean.TRUE.equals(done);
            secondary.setText(signIn ? R.string.first_run_sign_in : R.string.first_run_change_hub);
            secondary.setOnClickListener(v -> {
                startActivity(signIn ? new Intent(this, LoginActivity.class) : new Intent(this, ServerSetupActivity.class));
                finish();
            });
        });
    }
}
