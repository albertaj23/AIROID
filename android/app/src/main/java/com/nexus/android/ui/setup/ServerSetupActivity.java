package com.nexus.android.ui.setup;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import java.util.Locale;
import android.view.View;
import android.widget.TextView;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.nexus.android.MainActivity;
import com.nexus.android.R;
import com.nexus.android.system.HubScanner;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.login.LoginActivity;
import com.nexus.core.ServerConfig;
import java.util.List;

/**
 * Server setup: manual host/port, "Test connection" ({@code GET /health}), "Find hubs on this
 * network" (NSD) and the {@code nexus://connect?url=…} pairing link, which only pre-fills the form
 * (AND-003). Switching away from a configured hub is confirmed before anything changes.
 */
public class ServerSetupActivity extends BaseActivity {
    private ServerSetupViewModel vm;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_server_setup);
        setupToolbar(R.string.setup_title, false);
        vm = viewModel(ServerSetupViewModel.class);

        TextView host = findViewById(R.id.host);
        TextView port = findViewById(R.id.port);
        TextView status = findViewById(R.id.status);
        View progress = findViewById(R.id.progress);
        View findHubs = findViewById(R.id.find_hubs);
        if (savedInstanceState == null) {
            ServerConfig current = vm.current();
            if (current != null) {
                host.setText(current.formHost());
                port.setText(String.valueOf(current.port()));
            } else {
                port.setText(String.valueOf(ServerConfig.DEFAULT_PORT));
            }
        }

        // Typing https:// moves the port from the home hub's default to 443, and back.
        host.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {}

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {}

            @Override
            public void afterTextChanged(Editable s) {
                boolean https = s.toString().trim().toLowerCase(Locale.ROOT).startsWith("https://");
                String typed = port.getText().toString();
                if (https && typed.equals(String.valueOf(ServerConfig.DEFAULT_PORT))) {
                    port.setText(String.valueOf(ServerConfig.HTTPS_PORT));
                } else if (!https && typed.equals(String.valueOf(ServerConfig.HTTPS_PORT))) {
                    port.setText(String.valueOf(ServerConfig.DEFAULT_PORT));
                }
            }
        });

        vm.status().observe(this, s -> {
            progress.setVisibility(s.busy ? View.VISIBLE : View.GONE);
            status.setText(s.message == null ? "" : s.message.resolve(this));
        });
        vm.saved().observe(this, shot -> {
            Boolean loggedIn = shot == null ? null : shot.take();
            if (loggedIn == null) return;
            startActivity(new Intent(this, loggedIn ? MainActivity.class : LoginActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
            finish();
        });
        vm.prefill().observe(this, shot -> {
            ServerConfig hub = shot == null ? null : shot.take();
            if (hub == null) return;
            host.setText(hub.formHost());
            port.setText(String.valueOf(hub.port()));
        });
        vm.confirmSwitch().observe(this, shot -> {
            ServerSetupViewModel.SwitchPrompt p = shot == null ? null : shot.take();
            if (p == null) return;
            new MaterialAlertDialogBuilder(this)
                    .setTitle(R.string.setup_switch_title)
                    .setMessage(getString(p.needsSignIn ? R.string.setup_switch_message : R.string.setup_switch_message_signed_in,
                            p.from.display(), p.to.display()))
                    .setNegativeButton(R.string.cancel, null)
                    .setPositiveButton(R.string.setup_switch_confirm, (d, w) -> vm.confirm(p))
                    .show();
        });
        vm.scanning().observe(this, busy -> findHubs.setEnabled(!Boolean.TRUE.equals(busy)));
        vm.scanResults().observe(this, shot -> {
            List<HubScanner.Hub> hubs = shot == null ? null : shot.take();
            if (hubs == null || hubs.isEmpty()) return;
            String[] labels = new String[hubs.size()];
            for (int i = 0; i < hubs.size(); i++) {
                HubScanner.Hub h = hubs.get(i);
                labels[i] = h.name.isEmpty() ? h.preferred().display() : h.name + " (" + h.preferred().display() + ")";
            }
            new MaterialAlertDialogBuilder(this)
                    .setTitle(R.string.setup_scan_found)
                    .setItems(labels, (d, which) -> vm.choose(hubs.get(which)))
                    .setNegativeButton(R.string.cancel, null)
                    .show();
        });
        findViewById(R.id.test_connection).setOnClickListener(v -> vm.testConnection(text(host), text(port)));
        findViewById(R.id.save).setOnClickListener(v -> vm.save(text(host), text(port)));
        findHubs.setOnClickListener(v -> vm.scanForHubs());

        if (savedInstanceState == null) handleLink(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleLink(intent);
    }

    /** A {@code nexus://connect} VIEW intent: only its URL is used (see HubLink). */
    private void handleLink(Intent intent) {
        Uri data = intent == null ? null : intent.getData();
        if (data != null && Intent.ACTION_VIEW.equals(intent.getAction())) vm.openLink(data.toString());
    }
}
