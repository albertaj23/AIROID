package com.nexus.android.ui.detail;

import com.nexus.android.ui.udp.RealDeviceActivity;
import com.nexus.core.dto.ServerUdpInfo;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.widget.RadioGroup;
import android.widget.TextView;
import android.widget.Toast;
import androidx.annotation.NonNull;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.google.android.material.textfield.MaterialAutoCompleteTextView;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.DeviceUi;
import com.nexus.android.ui.UiText;
import com.nexus.android.ui.history.CommandHistoryActivity;
import com.nexus.android.ui.groups.GroupChoice;
import com.nexus.android.ui.groups.MoveConfirm;
import com.nexus.core.dto.Device;
import com.nexus.core.present.ActivityAccessRules;
import com.nexus.core.dto.Group;
import com.nexus.core.present.DeviceForms;
import com.nexus.core.present.DevicePresenter;
import com.nexus.core.present.GroupMoves;
import java.util.List;
import java.util.Set;

/** Device detail: status, generated controls, edit / remove / simulator online toggle. */
public class DeviceDetailActivity extends BaseActivity {
    static final String EXTRA_ID = "deviceId";

    private DeviceDetailViewModel vm;
    private boolean seen;

    public static Intent intent(Context context, String deviceId) {
        return new Intent(context, DeviceDetailActivity.class).putExtra(EXTRA_ID, deviceId);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_device_detail);
        setupToolbar(R.string.devices_title, true);
        bindConnectionBanner();
        bindToNetwork(false);
        vm = viewModel(DeviceDetailViewModel.class);
        vm.init(getIntent().getStringExtra(EXTRA_ID));

        View dot = findViewById(R.id.status_dot);
        TextView status = findViewById(R.id.status);
        TextView error = findViewById(R.id.command_error);
        CapabilityControls controls = new CapabilityControls(findViewById(R.id.controls), vm::send);

        vm.device().observe(this, d -> {
            if (d == null) {
                if (seen) {
                    Toast.makeText(this, R.string.detail_gone, Toast.LENGTH_SHORT).show();
                    finish();
                }
                return;
            }
            seen = true;
            if (getSupportActionBar() != null) getSupportActionBar().setTitle(d.name);
            DeviceUi.tintStatus(dot, d.status);
            status.setText(getString(R.string.detail_status, getString(DeviceUi.statusLabel(d.status))));
            controls.bind(d, vm.sending().getValue());
            bindUdp(d);
            invalidateOptionsMenu();
        });
        repository().hiddenActivityNetworks().observe(this, h -> invalidateOptionsMenu());
        vm.udpInfo().observe(this, info -> bindUdp(vm.device().getValue()));
        observeAccess(() -> {
            bindUdp(vm.device().getValue());
            invalidateOptionsMenu();
        });
        findViewById(R.id.udp_rotate).setOnClickListener(v -> confirmRotate());
        findViewById(R.id.udp_revoke).setOnClickListener(v -> confirmRevoke());
        vm.sending().observe(this, s -> controls.bind(vm.device().getValue(), s));
        vm.commandError().observe(this, e -> {
            error.setVisibility(e == null ? View.GONE : View.VISIBLE);
            error.setText(e == null ? "" : e.resolve(this));
        });
        vm.message().observe(this, shot -> {
            UiText m = shot == null ? null : shot.take();
            if (m != null) Toast.makeText(this, m.resolve(this), Toast.LENGTH_LONG).show();
        });
        vm.removed().observe(this, shot -> {
            if (shot != null && shot.take() != null) finish();
        });
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        getMenuInflater().inflate(R.menu.menu_device_detail, menu);
        return true;
    }

    @Override
    public boolean onPrepareOptionsMenu(Menu menu) {
        Device d = vm.device().getValue();
        MenuItem sim = menu.findItem(R.id.action_sim_toggle);
        boolean simulated = d != null && "simulator".equals(d.connection);
        boolean manage = manages(d);
        sim.setVisible(simulated && manage);
        menu.findItem(R.id.action_edit).setVisible(manage);
        // A device's history is activity: hidden where its network hides activity from this account.
        Set<String> hidden = repository().hiddenActivityNetworks().getValue();
        menu.findItem(R.id.action_history).setVisible(d != null && ActivityAccessRules.allowed(d.networkId, hidden));
        menu.findItem(R.id.action_remove).setVisible(manage);
        if (simulated) sim.setTitle("offline".equals(d.status) ? R.string.menu_sim_online : R.string.menu_sim_offline);
        return super.onPrepareOptionsMenu(menu);
    }

    @Override
    public boolean onOptionsItemSelected(@NonNull MenuItem item) {
        Device d = vm.device().getValue();
        if (d == null) return super.onOptionsItemSelected(item);
        int id = item.getItemId();
        if (id == R.id.action_edit) {
            showEdit(d);
            return true;
        }
        if (id == R.id.action_history) {
            startActivity(CommandHistoryActivity.intent(this, d.id));
            return true;
        }
        if (id == R.id.action_sim_toggle) {
            vm.setSimulatorOnline("offline".equals(d.status));
            return true;
        }
        if (id == R.id.action_remove) {
            new MaterialAlertDialogBuilder(this)
                    .setTitle(getString(R.string.remove_title, d.name))
                    .setMessage(R.string.remove_message)
                    .setNegativeButton(R.string.cancel, null)
                    .setPositiveButton(R.string.remove_confirm, (dlg, w) -> vm.remove())
                    .show();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    /** Whether the account administers this device's network. */
    private boolean manages(Device d) {
        return d == null || d.networkId == null ? canManage() : canManage(d.networkId);
    }

    /** Real devices: the waiting state until the first hello, and (admin) connection and key actions. */
    private void bindUdp(Device d) {
        boolean udp = d != null && "udp".equals(d.connection);
        findViewById(R.id.udp_waiting).setVisibility(
                udp && (d.capabilities == null || d.capabilities.isEmpty()) ? View.VISIBLE : View.GONE);
        findViewById(R.id.udp_section).setVisibility(udp && manages(d) ? View.VISIBLE : View.GONE);
        if (!udp || !manages(d)) return;
        vm.loadUdpInfo();
        ((TextView) findViewById(R.id.udp_details)).setText(udpDetails(d, vm.udpInfo().getValue()));
    }

    private String udpDetails(Device d, ServerUdpInfo info) {
        boolean relay = d.adapterConfig != null && "relay".equals(d.adapterConfig.get("via"));
        StringBuilder out = new StringBuilder(getString(R.string.udp_detail_mode,
                getString(relay ? R.string.udp_relay : R.string.udp_direct)));
        out.append('\n').append(getString(R.string.udp_detail_id, d.id));
        if (info != null && relay && info.relay != null) {
            out.append('\n').append(getString(R.string.udp_detail_address, info.relay.host, info.relay.port))
                    .append('\n').append(getString(R.string.udp_detail_hub_id, info.relay.hubId));
        } else if (info != null && !relay && info.direct != null) {
            out.append('\n').append(getString(R.string.udp_detail_address, info.direct.host, info.direct.port));
        }
        return out.toString();
    }

    private void confirmRotate() {
        Device d = vm.device().getValue();
        if (d == null) return;
        new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.udp_rotate)
                .setMessage(getString(R.string.udp_rotate_confirm, d.name))
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.udp_rotate, (dlg, w) -> startActivity(RealDeviceActivity.rotate(this, d.id)))
                .show();
    }

    private void confirmRevoke() {
        Device d = vm.device().getValue();
        if (d == null) return;
        new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.udp_revoke)
                .setMessage(getString(R.string.udp_revoke_confirm, d.name))
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.udp_revoke, (dlg, w) -> vm.revokeKey())
                .show();
    }

    private void showEdit(Device d) {
        View form = View.inflate(this, R.layout.dialog_edit_device, null);
        TextView name = form.findViewById(R.id.edit_name);
        MaterialAutoCompleteTextView type = form.findViewById(R.id.edit_type);
        TextView metadata = form.findViewById(R.id.edit_metadata);
        name.setText(d.name);
        type.setSimpleItems(DevicePresenter.DEVICE_TYPES.toArray(new String[0]));
        type.setText(d.type, false);
        metadata.setText(DeviceForms.formatMetadata(d.metadata));
        RadioGroup groupChoice = form.findViewById(R.id.edit_group);
        List<Group> groups = vm.groups();
        String current = vm.currentGroupId(d);
        GroupChoice.bind(groupChoice, groups, current);
        new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.edit_title)
                .setView(form)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.save, (dlg, w) -> {
                    String picked = GroupChoice.selected(groupChoice);
                    Group from = GroupMoves.movingFrom(d.id, picked, groups);
                    Runnable save = () -> vm.update(text(name), text(type), text(metadata), new DeviceForms.GroupChoice(picked));
                    Group to = null;
                    for (Group g : groups) if (g.id.equals(picked)) to = g;
                    if (from == null || to == null) save.run();
                    else MoveConfirm.show(this, d.name, from.name, to.name, save, null); // Cancel keeps everything as it was
                })
                .show();
    }
}
