package com.nexus.android.ui.network;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.TextView;
import com.nexus.android.MainActivity;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.Secure;
import com.nexus.android.ui.Times;
import java.time.ZoneId;

/**
 * Start a network: a name and, except for the hub's owner, a hub code. The new join code is shown
 * here once; the window is secure.
 */
public class CreateNetworkActivity extends BaseActivity {
    /** A network was created: after process death the code is gone and the form must not return. */
    private static final String STATE_MADE = "made";

    private CreateNetworkViewModel vm;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Secure.window(getWindow());
        setContentView(R.layout.activity_create_network);
        setupToolbar(R.string.create_network_title, true);
        bindConnectionBanner();
        vm = viewModel(CreateNetworkViewModel.class);
        if (savedInstanceState != null && savedInstanceState.getBoolean(STATE_MADE) && vm.made().getValue() == null) {
            openMain();
            return;
        }

        TextView name = findViewById(R.id.network_name_input);
        TextView code = findViewById(R.id.hub_code);
        View codeLayout = findViewById(R.id.hub_code_layout);
        View submit = findViewById(R.id.create_submit);
        TextView error = findViewById(R.id.error);
        View progress = findViewById(R.id.progress);

        observeAccess(() -> codeLayout.setVisibility(isHubOwner() ? View.GONE : View.VISIBLE));
        submit.setOnClickListener(v -> vm.create(text(name), isHubOwner() ? null : text(code)));
        findViewById(R.id.create_continue).setOnClickListener(v -> openMain());
        vm.busy().observe(this, b -> {
            boolean busy = Boolean.TRUE.equals(b);
            progress.setVisibility(busy ? View.VISIBLE : View.GONE);
            submit.setEnabled(!busy);
        });
        vm.error().observe(this, e -> {
            error.setVisibility(e == null ? View.GONE : View.VISIBLE);
            error.setText(e == null ? "" : e.resolve(this));
        });
        vm.made().observe(this, made -> {
            if (made == null) return;
            findViewById(R.id.create_form).setVisibility(View.GONE);
            findViewById(R.id.create_done).setVisibility(View.VISIBLE);
            ((TextView) findViewById(R.id.create_done_title))
                    .setText(getString(R.string.create_network_done, made.network.name));
            MadeCode.show(findViewById(R.id.made_code), made.joinCode == null ? null : made.joinCode.code,
                    made.joinCode == null ? null : getString(R.string.network_code_note,
                            Times.dateTime(made.joinCode.expiresAt, ZoneId.systemDefault())));
        });
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (vm != null && vm.made().getValue() != null) outState.putBoolean(STATE_MADE, true);
    }

    private void openMain() {
        startActivity(new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
        finish();
    }
}
