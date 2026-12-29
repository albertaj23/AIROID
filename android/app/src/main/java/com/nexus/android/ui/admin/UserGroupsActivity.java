package com.nexus.android.ui.admin;

import android.os.Bundle;
import android.view.View;
import android.widget.TextView;
import android.widget.Toast;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;
import com.google.android.material.button.MaterialButton;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.TwoLineAdapter;
import com.nexus.android.ui.UiText;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.User;
import com.nexus.core.dto.UserGroup;
import java.util.ArrayList;
import java.util.List;
import java.util.function.BiConsumer;
import java.util.function.Consumer;

/** Admin › User groups: list, create, rename, delete, members and device-group access. */
public class UserGroupsActivity extends BaseActivity {
    private UserGroupsViewModel vm;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_admin_list);
        setupToolbar(R.string.user_groups_title, true);
        bindConnectionBanner();
        bindToNetwork(true);
        vm = viewModel(UserGroupsViewModel.class);

        RecyclerView list = findViewById(R.id.list);
        list.setLayoutManager(new LinearLayoutManager(this));
        TwoLineAdapter adapter = new TwoLineAdapter(item -> actions((UserGroup) item.payload));
        list.setAdapter(adapter);
        TextView empty = findViewById(R.id.empty);
        empty.setText(R.string.user_groups_empty);
        vm.groups().observe(this, groups -> {
            List<TwoLineAdapter.Item> items = new ArrayList<>();
            for (UserGroup g : groups) {
                int members = g.userIds == null ? 0 : g.userIds.size();
                int grants = g.deviceGroupIds == null ? 0 : g.deviceGroupIds.size();
                String subtitle = getString(R.string.user_groups_item,
                        getResources().getQuantityString(R.plurals.user_groups_member_count, members, members),
                        getResources().getQuantityString(R.plurals.user_groups_grant_count, grants, grants));
                if (g.description != null && !g.description.isEmpty()) subtitle = g.description + "\n" + subtitle;
                items.add(new TwoLineAdapter.Item(g.id, g.name, subtitle, g));
            }
            adapter.submitList(items);
            empty.setVisibility(items.isEmpty() ? View.VISIBLE : View.GONE);
        });
        SwipeRefreshLayout swipe = findViewById(R.id.swipe_refresh);
        swipe.setOnRefreshListener(vm::load);
        vm.busy().observe(this, b -> swipe.setRefreshing(Boolean.TRUE.equals(b)));
        TextView error = findViewById(R.id.error);
        vm.error().observe(this, e -> {
            error.setVisibility(e == null ? View.GONE : View.VISIBLE);
            error.setText(e == null ? "" : e.resolve(this));
        });
        vm.message().observe(this, shot -> {
            UiText m = shot == null ? null : shot.take();
            if (m != null) Toast.makeText(this, m.resolve(this), Toast.LENGTH_LONG).show();
        });
        MaterialButton add = findViewById(R.id.action);
        add.setText(R.string.user_groups_new);
        add.setOnClickListener(v -> askName(R.string.user_groups_new, "", "", vm::create));
        observeAccess(() -> add.setVisibility(isMember() ? View.GONE : View.VISIBLE));
        vm.load();
    }

    private void actions(UserGroup g) {
        String[] labels = {
            getString(R.string.user_groups_members), getString(R.string.user_groups_grants),
            getString(R.string.user_groups_edit), getString(R.string.user_groups_delete)
        };
        new MaterialAlertDialogBuilder(this)
                .setTitle(g.name)
                .setItems(labels, (d, which) -> {
                    if (which == 0) editMembers(g);
                    else if (which == 1) editGrants(g);
                    else if (which == 2) {
                        askName(R.string.user_groups_edit, g.name, g.description,
                                (name, description) -> vm.rename(g, name, description));
                    } else confirmDelete(g);
                })
                .setNegativeButton(R.string.cancel, null)
                .show();
    }

    private void askName(int title, String name, String description, BiConsumer<String, String> onOk) {
        View form = View.inflate(this, R.layout.dialog_user_group, null);
        TextView nameField = form.findViewById(R.id.user_group_name);
        TextView descriptionField = form.findViewById(R.id.user_group_description);
        nameField.setText(name);
        descriptionField.setText(description);
        new MaterialAlertDialogBuilder(this)
                .setTitle(title)
                .setView(form)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.save, (d, w) -> onOk.accept(text(nameField), text(descriptionField)))
                .show();
    }

    private void editMembers(UserGroup g) {
        List<String> ids = new ArrayList<>();
        List<String> names = new ArrayList<>();
        for (User u : vm.users()) {
            ids.add(u.id);
            names.add(u.username);
        }
        pick(R.string.user_groups_members, R.string.user_groups_no_users, ids, names, g.userIds,
                picked -> vm.setMembers(g, picked));
    }

    private void editGrants(UserGroup g) {
        List<String> ids = new ArrayList<>();
        List<String> names = new ArrayList<>();
        for (Group d : vm.deviceGroups()) {
            ids.add(d.id);
            names.add(d.name);
        }
        pick(R.string.user_groups_grants, R.string.user_groups_no_device_groups, ids, names, g.deviceGroupIds,
                picked -> vm.setGrants(g, picked));
    }

    /** A multi-choice list; ids already chosen but not listed here are kept. */
    private void pick(int title, int none, List<String> ids, List<String> names, List<String> current,
            Consumer<List<String>> onSave) {
        MaterialAlertDialogBuilder dialog = new MaterialAlertDialogBuilder(this).setTitle(title);
        if (ids.isEmpty()) {
            dialog.setMessage(none).setPositiveButton(R.string.done, null).show();
            return;
        }
        List<String> before = current == null ? new ArrayList<>() : current;
        boolean[] checked = new boolean[ids.size()];
        for (int i = 0; i < ids.size(); i++) checked[i] = before.contains(ids.get(i));
        dialog.setMultiChoiceItems(names.toArray(new String[0]), checked, (d, which, on) -> checked[which] = on)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.save, (d, w) -> {
                    List<String> picked = new ArrayList<>();
                    for (String id : before) if (!ids.contains(id)) picked.add(id);
                    for (int i = 0; i < ids.size(); i++) if (checked[i]) picked.add(ids.get(i));
                    onSave.accept(picked);
                })
                .show();
    }

    private void confirmDelete(UserGroup g) {
        new MaterialAlertDialogBuilder(this)
                .setTitle(getString(R.string.user_groups_delete_title, g.name))
                .setMessage(R.string.user_groups_delete_message)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.user_groups_delete, (d, w) -> vm.delete(g))
                .show();
    }
}
