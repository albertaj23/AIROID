package com.nexus.android.ui.network;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import com.nexus.android.MainActivity;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.account.AccountActivity;
import com.nexus.android.ui.setup.ServerSetupActivity;
import com.nexus.core.dto.Access;

/**
 * Join or create a network. An account in no network lands here instead of on empty device lists,
 * and moves on by itself if a network appears; it is also reached from the menu.
 */
public class WelcomeActivity extends BaseActivity {
    private static final String STATE_LANDING = "landing";

    private boolean landing;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_welcome);
        setupToolbar(R.string.welcome_title, false);
        bindConnectionBanner();
        landing = savedInstanceState == null ? inNoNetwork() : savedInstanceState.getBoolean(STATE_LANDING);
        // From the menu there is somewhere to go back to.
        if (!landing && getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            ((com.google.android.material.appbar.MaterialToolbar) findViewById(R.id.toolbar))
                    .setNavigationOnClickListener(v -> finish());
        }

        findViewById(R.id.welcome_join).setOnClickListener(v -> startActivity(new Intent(this, JoinActivity.class)));
        findViewById(R.id.welcome_create)
                .setOnClickListener(v -> startActivity(new Intent(this, CreateNetworkActivity.class)));
        findViewById(R.id.welcome_account)
                .setOnClickListener(v -> startActivity(new Intent(this, AccountActivity.class)));
        View hubCodes = findViewById(R.id.welcome_hub_codes);
        hubCodes.setOnClickListener(v -> startActivity(new Intent(this, HubCodesActivity.class)));
        findViewById(R.id.welcome_server)
                .setOnClickListener(v -> startActivity(new Intent(this, ServerSetupActivity.class)));
        findViewById(R.id.welcome_sign_out).setOnClickListener(v -> container().io.execute(() -> {
            repository().logout();
            runOnUiThread(this::openLogin);
        }));
        observeAccess(() -> {
            hubCodes.setVisibility(isHubOwner() ? View.VISIBLE : View.GONE);
            Access access = repository().access().getValue();
            if (landing && !isFinishing() && access != null && access.networks != null && !access.networks.isEmpty()) {
                startActivity(new Intent(this, MainActivity.class)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
                finish();
            }
        });
    }

    private boolean inNoNetwork() {
        Access access = repository().access().getValue();
        return access != null && access.networks != null && access.networks.isEmpty();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putBoolean(STATE_LANDING, landing);
    }
}
