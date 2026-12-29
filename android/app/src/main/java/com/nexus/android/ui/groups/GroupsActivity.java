package com.nexus.android.ui.groups;

import android.os.Bundle;
import android.os.SystemClock;
import android.view.DragEvent;
import android.view.View;
import android.widget.TextView;
import android.widget.Toast;
import androidx.annotation.StringRes;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.appcompat.app.AlertDialog;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.google.android.material.slider.Slider;
import com.google.android.material.snackbar.Snackbar;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.UiText;
import com.nexus.android.ui.detail.DeviceDetailActivity;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.Group;
import com.nexus.core.present.GroupActions;
import com.nexus.core.present.GroupMoves;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/** Groups: list, create, rename, delete, edit members (FR-DEV-07). */
public class GroupsActivity extends BaseActivity {
    private static final long POLL_MS = 4000;
    static final int UNDO_MS = 8000;
    private GroupsViewModel vm;
    private boolean pollScheduled;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_groups);
        setupToolbar(R.string.groups_title, true);
        bindConnectionBanner();
        bindToNetwork(false);
        vm = viewModel(GroupsViewModel.class);

        RecyclerView list = findViewById(R.id.groups);
        list.setLayoutManager(new LinearLayoutManager(this));
        DragAutoScroll scroll = new DragAutoScroll(list);
        GroupsAdapter adapter = new GroupsAdapter(new GroupsAdapter.Listener() {
            @Override
            public void onPower(Group group, boolean on) {
                vm.runAction(group.id, GroupActions.POWER, on);
            }

            @Override
            public void onBrightness(GroupRow row) {
                askBrightness(row);
            }

            @Override
            public void onManage(Group group) {
                showActions(group);
            }

            @Override
            public void onMove(List<String> deviceIds, String target) {
                if (DropTarget.NEW_GROUP.equals(target)) {
                    askName(R.string.groups_create, "", name -> vm.moveToNewGroup(name, deviceIds));
                } else {
                    vm.move(deviceIds, target);
                }
            }

            @Override
            public void onOpenDevice(String deviceId) {
                startActivity(DeviceDetailActivity.intent(GroupsActivity.this, deviceId));
            }
        }, scroll);
        // Gaps and padding between the sections also scroll; a drop there is cancelled.
        list.setOnDragListener(scroll.wrap((v, e) ->
                e.getLocalState() instanceof DragPayload && e.getAction() != DragEvent.ACTION_DROP));
        list.setAdapter(adapter);
        View empty = findViewById(R.id.empty);
        vm.board().observe(this, board -> {
            adapter.submit(board);
            empty.setVisibility(board.groups.isEmpty() ? View.VISIBLE : View.GONE);
            schedulePoll();
        });
        vm.error().observe(this, shot -> {
            UiText m = shot == null ? null : shot.take();
            if (m != null) Toast.makeText(this, m.resolve(this), Toast.LENGTH_LONG).show();
        });
        vm.moveResults().observe(this, shot -> {
            if (shot == null) return;
            // An Undo offer is shown again after a rotation; anything else is said once.
            MoveResult r = shot.peek().kind == MoveResult.Kind.MOVED ? shot.peek() : shot.take();
            if (r != null) showMoveResult(r);
        });
        View create = findViewById(R.id.create_group);
        create.setOnClickListener(v -> askName(R.string.groups_create, "", vm::create));
        observeAccess(() -> {
            create.setVisibility(canManage() ? View.VISIBLE : View.GONE);
            ((TextView) empty).setText(isMember() ? R.string.access_none : R.string.groups_empty);
            adapter.setManage(canManage());
        });
    }

    /** The Snackbar is also TalkBack's announcement of the result (it is a polite live region). */
    private void showMoveResult(MoveResult r) {
        int undoLeft = 0;
        if (r.kind == MoveResult.Kind.MOVED) {
            long now = SystemClock.elapsedRealtime();
            if (r.undoDeadline == 0) r.undoDeadline = now + UNDO_MS;
            undoLeft = (int) (r.undoDeadline - now);
            if (r.undoClosed || undoLeft <= 0) return;
        }
        String who = r.device != null ? r.device
                : getResources().getQuantityString(R.plurals.groups_devices, r.count, r.count);
        String to = r.toName != null ? r.toName : getString(R.string.groups_ungrouped);
        String message;
        if (r.kind == MoveResult.Kind.FAILED) {
            message = getString(R.string.groups_move_failed, who, r.error.resolve(this));
        } else if (r.kind == MoveResult.Kind.UNDONE) {
            message = getString(R.string.groups_moved_back, who, to);
        } else if (r.toName == null && r.fromName != null) {
            message = getString(R.string.groups_removed_from, who, r.fromName);
        } else {
            message = getString(R.string.groups_moved_to, who, to);
        }
        Snackbar bar = Snackbar.make(findViewById(R.id.groups_root), message, Snackbar.LENGTH_LONG);
        if (r.kind == MoveResult.Kind.MOVED) {
            bar.setDuration(undoLeft);
            bar.setAction(R.string.undo, v -> {
                r.undoClosed = true;
                vm.undo(r);
            });
            bar.addCallback(new Snackbar.Callback() {
                @Override
                public void onDismissed(Snackbar dismissed, int event) {
                    if (event == DISMISS_EVENT_SWIPE) r.undoClosed = true;
                }
            });
        }
        bar.show();
    }

    private void showActions(Group g) {
        String[] actions = {getString(R.string.groups_rename), getString(R.string.groups_members), getString(R.string.groups_delete)};
        new MaterialAlertDialogBuilder(this)
                .setTitle(g.name)
                .setItems(actions, (d, which) -> {
                    if (which == 0) askName(R.string.groups_rename, g.name, name -> vm.rename(g.id, name));
                    else if (which == 1) editMembers(g);
                    else confirmDelete(g);
                })
                .show();
    }

    private void askName(@StringRes int title, String initial, Consumer<String> onOk) {
        View form = View.inflate(this, R.layout.dialog_text_input, null);
        TextView input = form.findViewById(R.id.text_input);
        input.setText(initial);
        new MaterialAlertDialogBuilder(this)
                .setTitle(title)
                .setView(form)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.save, (d, w) -> {
                    String name = text(input).trim();
                    if (!name.isEmpty()) onOk.accept(name);
                })
                .show();
    }

    /** Brightness for every light of the group: a slider over the members' range, then one group command. */
    private void askBrightness(GroupRow row) {
        GroupActions a = row.actions;
        int min = (int) Math.round(a.brightnessMin);
        int max = Math.max(min + 1, (int) Math.round(a.brightnessMax));
        View form = View.inflate(this, R.layout.dialog_brightness, null);
        Slider slider = form.findViewById(R.id.brightness_slider);
        TextView value = form.findViewById(R.id.brightness_value);
        slider.setValueFrom(min);
        slider.setValueTo(max);
        slider.setStepSize(1f);
        slider.setValue(Math.min(max, Math.max(min, Math.round((min + max) / 2f))));
        value.setText(getString(R.string.groups_brightness_value, (int) slider.getValue()));
        slider.addOnChangeListener((s, v, fromUser) -> value.setText(getString(R.string.groups_brightness_value, (int) v)));
        new MaterialAlertDialogBuilder(this)
                .setTitle(getString(R.string.groups_brightness_title, row.group.name))
                .setView(form)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.groups_brightness_set,
                        (d, w) -> vm.runAction(row.group.id, GroupActions.BRIGHTNESS, (long) slider.getValue()))
                .show();
    }

    /** Re-asks the hub for members still waiting, a few seconds apart, in case a realtime result was missed. */
    private void schedulePoll() {
        if (pollScheduled || !vm.hasPending()) return;
        pollScheduled = true;
        findViewById(R.id.groups).postDelayed(() -> {
            pollScheduled = false;
            if (vm.hasPending()) {
                vm.pollPending();
                schedulePoll();
            }
        }, POLL_MS);
    }

    /**
     * Single choice per device (ADR-0011): a device already in another group is tagged "in Kitchen",
     * and checking it asks "Move X from A to B?" first; Cancel leaves it unchecked.
     */
    private void editMembers(Group g) {
        List<Device> devices = vm.devices();
        String[] names = new String[devices.size()];
        boolean[] checked = new boolean[devices.size()];
        for (int i = 0; i < devices.size(); i++) {
            Device d = devices.get(i);
            Group other = GroupMoves.movingFrom(d.id, g.id, vm.currentGroups());
            names[i] = other == null ? d.name : getString(R.string.group_member_item, d.name, other.name);
            checked[i] = g.deviceIds != null && g.deviceIds.contains(d.id);
        }
        AlertDialog[] dialog = new AlertDialog[1];
        dialog[0] = new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.groups_members)
                .setMultiChoiceItems(names, checked, (d, which, isChecked) -> {
                    checked[which] = isChecked;
                    Device device = devices.get(which);
                    Group from = GroupMoves.movingFrom(device.id, g.id, vm.currentGroups());
                    if (!isChecked || from == null) return;
                    MoveConfirm.show(this, device.name, from.name, g.name, () -> { }, () -> {
                        checked[which] = false;
                        dialog[0].getListView().setItemChecked(which, false);
                    });
                })
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.save, (d, w) -> {
                    List<String> ids = new ArrayList<>();
                    for (int i = 0; i < devices.size(); i++) if (checked[i]) ids.add(devices.get(i).id);
                    vm.setMembers(g.id, ids);
                })
                .create();
        dialog[0].show();
    }

    private void confirmDelete(Group g) {
        new MaterialAlertDialogBuilder(this)
                .setTitle(getString(R.string.groups_delete_title, g.name))
                .setMessage(R.string.groups_delete_message)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.groups_delete, (d, w) -> vm.delete(g.id))
                .show();
    }
}
