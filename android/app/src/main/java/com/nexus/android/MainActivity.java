package com.nexus.android;

import com.nexus.android.ui.udp.RealDeviceActivity;
import com.nexus.android.ui.admin.UserGroupsActivity;
import com.nexus.core.DeviceStore;
import com.nexus.core.dto.Access;
import android.widget.TextView;
import android.content.Intent;
import android.os.Bundle;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.widget.Toast;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import androidx.annotation.NonNull;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;
import com.google.android.material.chip.Chip;
import com.google.android.material.chip.ChipGroup;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.SyncBanner;
import com.nexus.android.ui.account.AccountActivity;
import com.nexus.android.ui.admin.UsersActivity;
import com.nexus.android.ui.add.AddDeviceActivity;
import com.nexus.android.ui.detail.DeviceDetailActivity;
import com.nexus.android.ui.discovery.DiscoveryActivity;
import com.nexus.android.ui.devices.DeviceListAdapter;
import com.nexus.android.ui.devices.DeviceListViewModel;
import com.nexus.android.ui.events.EventsActivity;
import com.nexus.core.present.ActivityAccessRules;
import java.util.Set;
import com.nexus.android.ui.groups.GroupsActivity;
import com.nexus.android.ui.login.LoginActivity;
import com.nexus.android.ui.setup.ServerSetupActivity;
import com.nexus.android.ui.network.HubCodesActivity;
import com.nexus.android.ui.network.NetworkActivity;
import com.nexus.android.ui.network.WelcomeActivity;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.NetworkMembership;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

/**
 * Launcher: routes to server setup or login when needed, otherwise shows the device list grouped
 * by category, a group filter, pull-to-refresh and the connection banner (FR-UI-03/06/07).
 *
 * <p>Networks (ADR-0016): everything shown is the chosen network's; a switcher appears with two or
 * more; an account in none goes to join-or-create; a pending request shows who is to approve it.
 */
public class MainActivity extends BaseActivity {
    private DeviceListViewModel vm;
    private View listArea;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (repository().server() == null) {
            route(ServerSetupActivity.class);
            return;
        }
        if (!repository().isLoggedIn()) {
            route(LoginActivity.class);
            return;
        }
        setContentView(R.layout.activity_main);
        setupToolbar(R.string.devices_title, false);
        bindConnectionBanner();
        bindEmailBanner();
        vm = viewModel(DeviceListViewModel.class);

        RecyclerView list = findViewById(R.id.devices);
        listArea = findViewById(R.id.swipe_refresh);
        list.setLayoutManager(new LinearLayoutManager(this));
        DeviceListAdapter adapter = new DeviceListAdapter(d -> startActivity(DeviceDetailActivity.intent(this, d.id)));
        list.setAdapter(adapter);
        TextView empty = findViewById(R.id.empty);
        vm.rows().observe(this, rows -> {
            adapter.submitList(rows);
            empty.setVisibility(rows.isEmpty() ? View.VISIBLE : View.GONE);
        });

        SwipeRefreshLayout swipe = (SwipeRefreshLayout) listArea;
        swipe.setOnRefreshListener(vm::refresh);
        vm.refreshing().observe(this, r -> swipe.setRefreshing(Boolean.TRUE.equals(r)));
        vm.error().observe(this, shot -> {
            if (shot == null) return;
            com.nexus.android.ui.UiText msg = shot.take();
            if (msg != null) Toast.makeText(this, msg.resolve(this), Toast.LENGTH_LONG).show();
        });
        vm.loggedOut().observe(this, shot -> {
            if (shot != null && shot.take() != null) openLogin();
        });

        ChipGroup filter = findViewById(R.id.group_filter);
        vm.groups().observe(this, groups -> bindFilter(filter, groups));
        findViewById(R.id.add_device).setOnClickListener(v -> startActivity(new Intent(this, AddDeviceActivity.class)));
        // The role decides what can be managed; a member sees only the granted device groups.
        View add = findViewById(R.id.add_device);
        TextView switcher = findViewById(R.id.network_switcher);
        switcher.setOnClickListener(v -> chooseNetwork());
        observeAccess(() -> {
            if (isFinishing()) return;
            Access access = repository().access().getValue();
            if (access != null && access.networks != null && access.networks.isEmpty()) {
                route(WelcomeActivity.class); // no empty device lists for an account in no network
                return;
            }
            bindNetwork(switcher);
            add.setVisibility(canManage() && !isPending() ? View.VISIBLE : View.GONE);
            empty.setText(emptyText());
            invalidateOptionsMenu();
        });
        repository().hiddenActivityNetworks().observe(this, h -> invalidateOptionsMenu());
    }

    private NetworkMembership chosen() {
        return membership(repository().selectedNetwork().getValue());
    }

    private boolean isPending() {
        NetworkMembership m = chosen();
        return m != null && "pending".equals(m.status);
    }

    private List<NetworkMembership> memberships() {
        Access access = repository().access().getValue();
        return access == null || access.networks == null ? new ArrayList<>() : access.networks;
    }

    /** The switcher (two or more networks) and, for a pending request, the waiting message. */
    private void bindNetwork(TextView switcher) {
        NetworkMembership current = chosen();
        switcher.setVisibility(memberships().size() >= 2 && current != null ? View.VISIBLE : View.GONE);
        if (current != null) switcher.setText(getString(R.string.network_switcher, current.name));
        boolean pending = isPending();
        TextView waiting = findViewById(R.id.pending);
        waiting.setVisibility(pending ? View.VISIBLE : View.GONE);
        if (pending) {
            List<String> admins = repository().pendingAdmins(current.id);
            waiting.setText(getString(R.string.network_pending, admins.isEmpty()
                    ? getString(R.string.network_pending_admin) : String.join(", ", admins), current.name));
        }
        listArea.setVisibility(pending ? View.GONE : View.VISIBLE);
        findViewById(R.id.group_filter_scroll).setVisibility(pending ? View.GONE : View.VISIBLE);
    }

    private void chooseNetwork() {
        List<NetworkMembership> all = new ArrayList<>(memberships());
        String[] names = new String[all.size()];
        int checked = -1;
        for (int i = 0; i < all.size(); i++) {
            NetworkMembership m = all.get(i);
            names[i] = "pending".equals(m.status) ? getString(R.string.network_item_pending, m.name) : m.name;
            if (m.id.equals(repository().selectedNetwork().getValue())) checked = i;
        }
        new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.network_choose)
                .setSingleChoiceItems(names, checked, (d, which) -> {
                    repository().selectNetwork(all.get(which).id);
                    d.dismiss();
                })
                .setNegativeButton(R.string.cancel, null)
                .show();
    }

    /** Stale data stays visible but dimmed (ADR-0008: marked stale after 10 s without a connection). */
    @Override
    protected void onSyncBanner(SyncBanner banner) {
        if (listArea != null) listArea.setAlpha(banner.stale ? 0.5f : 1f);
    }

    @Override
    public boolean onPrepareOptionsMenu(Menu menu) {
        boolean admin = canManage() && !isPending();
        boolean owner = isHubOwner();
        for (int id : new int[] {R.id.action_user_groups, R.id.action_discovery, R.id.action_real_device}) {
            visible(menu, id, admin);
        }
        visible(menu, R.id.action_users, owner);
        visible(menu, R.id.action_hub_codes, owner);
        visible(menu, R.id.action_groups, !isPending());
        // Activity is hidden while the network on screen hides it from this account (contract 2.4.0).
        Set<String> hidden = repository().hiddenActivityNetworks().getValue();
        boolean activity = ActivityAccessRules.allowed(repository().selectedNetwork().getValue(), hidden);
        visible(menu, R.id.action_events, !isPending() && activity);
        Access access = repository().access().getValue();
        visible(menu, R.id.action_network, chosen() != null && !isPending());
        visible(menu, R.id.action_add_network, access != null && access.networks != null);
        return super.onPrepareOptionsMenu(menu);
    }

    private static void visible(Menu menu, int id, boolean visible) {
        MenuItem item = menu.findItem(id);
        if (item != null) item.setVisible(visible);
    }

    private int emptyText() {
        if (!isMember()) return R.string.devices_empty;
        Access access = repository().access().getValue();
        boolean none = access != null && (access.deviceGroupIds == null || access.deviceGroupIds.isEmpty());
        DeviceStore.Snapshot s = repository().store().getValue();
        if (chosen() != null) none = s == null || s.groups.isEmpty(); // the chosen network's grants
        return none ? R.string.access_none : R.string.access_no_devices;
    }

    private void route(Class<?> target) {
        startActivity(new Intent(this, target));
        finish();
    }

    private void bindFilter(ChipGroup filter, List<Group> groups) {
        String selected = vm.groupFilter().getValue();
        filter.setOnCheckedStateChangeListener(null);
        filter.removeAllViews();
        filter.addView(chip(getString(R.string.devices_all), null, selected == null));
        boolean found = selected == null;
        for (Group g : groups) {
            boolean on = g.id.equals(selected);
            found |= on;
            filter.addView(chip(g.name, g.id, on));
        }
        if (!found) {
            ((Chip) filter.getChildAt(0)).setChecked(true);
            vm.setGroupFilter(null);
        }
        filter.setOnCheckedStateChangeListener((group, ids) -> {
            if (ids.isEmpty()) return;
            Chip c = group.findViewById(ids.get(0));
            String id = c == null ? null : (String) c.getTag();
            if (!Objects.equals(id, vm.groupFilter().getValue())) vm.setGroupFilter(id);
        });
    }

    private Chip chip(String label, String groupId, boolean checked) {
        Chip c = new Chip(this);
        c.setId(View.generateViewId());
        c.setText(label);
        c.setTag(groupId);
        c.setCheckable(true);
        c.setChecked(checked);
        return c;
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        getMenuInflater().inflate(R.menu.menu_main, menu);
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(@NonNull MenuItem item) {
        int id = item.getItemId();
        if (id == R.id.action_groups) {
            startActivity(new Intent(this, GroupsActivity.class));
            return true;
        }
        if (id == R.id.action_events) {
            startActivity(new Intent(this, EventsActivity.class));
            return true;
        }
        if (id == R.id.action_discovery) {
            startActivity(new Intent(this, DiscoveryActivity.class));
            return true;
        }
        if (id == R.id.action_account) {
            startActivity(new Intent(this, AccountActivity.class));
            return true;
        }
        if (id == R.id.action_users) {
            startActivity(new Intent(this, UsersActivity.class));
            return true;
        }
        if (id == R.id.action_user_groups) {
            startActivity(new Intent(this, UserGroupsActivity.class));
            return true;
        }
        if (id == R.id.action_real_device) {
            startActivity(new Intent(this, RealDeviceActivity.class));
            return true;
        }
        if (id == R.id.action_network) {
            String network = repository().selectedNetwork().getValue();
            if (network != null) startActivity(NetworkActivity.intent(this, network));
            return true;
        }
        if (id == R.id.action_add_network) {
            startActivity(new Intent(this, WelcomeActivity.class));
            return true;
        }
        if (id == R.id.action_hub_codes) {
            startActivity(new Intent(this, HubCodesActivity.class));
            return true;
        }
        if (id == R.id.action_server) {
            startActivity(new Intent(this, ServerSetupActivity.class));
            return true;
        }
        if (id == R.id.action_logout) {
            vm.logout();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }
}
