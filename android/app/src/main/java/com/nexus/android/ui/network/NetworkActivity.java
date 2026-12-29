package com.nexus.android.ui.network;

import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.google.android.material.materialswitch.MaterialSwitch;
import com.google.android.material.textfield.TextInputLayout;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.Secure;
import com.nexus.android.ui.Times;
import com.nexus.android.ui.UiText;
import com.nexus.core.dto.IssuedJoinCode;
import com.nexus.core.dto.MyNetwork;
import com.nexus.core.dto.NetworkMember;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;

/**
 * The chosen network: its admins manage members, requests, the join code, the name, approval and
 * deletion; everyone can leave. Secure window: a made code is shown here. Names are other people's
 * text and are only ever set as plain text.
 */
public class NetworkActivity extends BaseActivity {
    private static final String EXTRA_NETWORK = "networkId";

    private NetworkViewModel vm;
    private String networkId;

    public static Intent intent(Context context, String networkId) {
        return new Intent(context, NetworkActivity.class).putExtra(EXTRA_NETWORK, networkId);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Secure.window(getWindow());
        setContentView(R.layout.activity_network);
        setupToolbar(R.string.network_title, true);
        bindConnectionBanner();
        vm = viewModel(NetworkViewModel.class);
        networkId = getIntent().getStringExtra(EXTRA_NETWORK);
        bindToNetwork(false);

        vm.state().observe(this, s -> render());
        vm.issued().observe(this, this::renderIssued);
        vm.busy().observe(this, b -> findViewById(R.id.progress)
                .setVisibility(Boolean.TRUE.equals(b) ? View.VISIBLE : View.INVISIBLE));
        vm.message().observe(this, shot -> {
            UiText m = shot == null ? null : shot.take();
            if (m != null) Toast.makeText(this, m.resolve(this), Toast.LENGTH_LONG).show();
        });
        vm.closed().observe(this, shot -> {
            if (shot != null && shot.take() != null) finish();
        });

        findViewById(R.id.network_rename).setOnClickListener(v -> rename());
        MaterialSwitch approval = findViewById(R.id.network_approval);
        approval.setOnClickListener(v -> vm.setApproveJoins(approval.isChecked()));
        findViewById(R.id.code_make).setOnClickListener(v -> vm.makeCode());
        findViewById(R.id.code_revoke).setOnClickListener(v -> confirm(R.string.network_code_revoke,
                getString(R.string.network_code_revoke_confirm), vm::revokeCode));
        findViewById(R.id.network_leave).setOnClickListener(v -> confirm(R.string.network_leave,
                getString(R.string.network_leave_confirm, name()), vm::leave));
        findViewById(R.id.network_delete).setOnClickListener(v -> delete());
        // Requests and role changes arrive as access.changed; the first delivery is the first load.
        repository().access().observe(this, a -> load());
        if (repository().access().getValue() == null) load();
        observeAccess(this::render);
    }

    private void load() {
        vm.load(networkId, canManage(networkId));
    }

    private String name() {
        NetworkViewModel.State s = vm.state().getValue();
        return s == null ? "" : s.network.name;
    }

    private void render() {
        NetworkViewModel.State s = vm.state().getValue();
        boolean admin = canManage(networkId);
        findViewById(R.id.network_admin).setVisibility(admin && s != null ? View.VISIBLE : View.GONE);
        findViewById(R.id.network_delete).setVisibility(admin && s != null ? View.VISIBLE : View.GONE);
        findViewById(R.id.network_leave).setVisibility(s != null ? View.VISIBLE : View.GONE);
        if (s == null) return;
        MyNetwork n = s.network;
        ((TextView) findViewById(R.id.network_name)).setText(n.name);
        ((TextView) findViewById(R.id.network_role)).setText("admin".equals(n.role)
                ? R.string.network_you_admin : R.string.network_you_member);
        if (!admin) return;
        ((MaterialSwitch) findViewById(R.id.network_approval)).setChecked(Boolean.TRUE.equals(n.approveJoins));
        TextView status = findViewById(R.id.code_status);
        if (s.joinCode == null) {
            status.setText(R.string.network_code_none);
        } else {
            int left = s.joinCode.usesLeft == null ? 0 : s.joinCode.usesLeft;
            status.setText(getString(R.string.network_code_status,
                    getResources().getQuantityString(R.plurals.network_code_uses, left, left),
                    Times.dateTime(s.joinCode.expiresAt, ZoneId.systemDefault())));
        }
        findViewById(R.id.code_revoke).setVisibility(s.joinCode == null ? View.GONE : View.VISIBLE);
        members(s.members);
    }

    private void members(List<NetworkMember> all) {
        LinearLayout pending = findViewById(R.id.pending_list);
        LinearLayout active = findViewById(R.id.member_list);
        pending.removeAllViews();
        active.removeAllViews();
        for (NetworkMember m : all) {
            boolean waiting = "pending".equals(m.status);
            row(waiting ? pending : active, m, waiting ? R.string.network_waiting
                    : "admin".equals(m.role) ? R.string.role_admin : R.string.role_member);
        }
        findViewById(R.id.pending_header).setVisibility(pending.getChildCount() == 0 ? View.GONE : View.VISIBLE);
    }

    private void row(ViewGroup list, NetworkMember m, int subtitle) {
        View row = getLayoutInflater().inflate(R.layout.item_two_line, list, false);
        ((TextView) row.findViewById(R.id.title)).setText(m.username);
        ((TextView) row.findViewById(R.id.subtitle)).setText(subtitle);
        row.setOnClickListener(v -> actions(m));
        list.addView(row);
    }

    private void actions(NetworkMember m) {
        List<String> labels = new ArrayList<>();
        List<Runnable> runs = new ArrayList<>();
        if ("pending".equals(m.status)) {
            labels.add(getString(R.string.network_approve));
            runs.add(() -> vm.approve(m.userId));
            labels.add(getString(R.string.network_turn_down));
            runs.add(() -> confirm(R.string.network_turn_down,
                    getString(R.string.network_turn_down_confirm, m.username), () -> vm.remove(m.userId)));
        } else {
            boolean admin = "admin".equals(m.role);
            labels.add(getString(admin ? R.string.network_make_member : R.string.network_make_admin));
            runs.add(() -> vm.setRole(m.userId, admin ? "member" : "admin"));
            labels.add(getString(R.string.network_remove_member));
            runs.add(() -> confirm(R.string.network_remove_member,
                    getString(R.string.network_remove_confirm, m.username), () -> vm.remove(m.userId)));
        }
        new MaterialAlertDialogBuilder(this)
                .setTitle(m.username)
                .setItems(labels.toArray(new String[0]), (d, which) -> runs.get(which).run())
                .setNegativeButton(R.string.cancel, null)
                .show();
    }

    private void renderIssued(IssuedJoinCode code) {
        MadeCode.show(findViewById(R.id.made_code), code == null ? null : code.code,
                code == null ? null : getString(R.string.network_code_note,
                        Times.dateTime(code.expiresAt, ZoneId.systemDefault())));
    }

    private void confirm(int title, String message, Runnable yes) {
        new MaterialAlertDialogBuilder(this)
                .setTitle(title)
                .setMessage(message)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(title, (d, w) -> yes.run())
                .show();
    }

    private void rename() {
        View form = View.inflate(this, R.layout.dialog_text_input, null);
        TextView input = form.findViewById(R.id.text_input);
        ((TextInputLayout) form.findViewById(R.id.text_input_layout)).setHint(getString(R.string.network_name));
        input.setText(name());
        new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.network_rename)
                .setView(form)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.save, (d, w) -> vm.rename(text(input)))
                .show();
    }

    private void delete() {
        View form = View.inflate(this, R.layout.dialog_text_input, null);
        TextView input = form.findViewById(R.id.text_input);
        ((TextInputLayout) form.findViewById(R.id.text_input_layout)).setHint(getString(R.string.network_name));
        new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.network_delete)
                .setMessage(getString(R.string.network_delete_confirm, name()))
                .setView(form)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.network_delete, (d, w) -> vm.delete(text(input)))
                .show();
    }
}
