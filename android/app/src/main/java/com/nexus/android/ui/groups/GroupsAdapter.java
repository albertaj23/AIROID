package com.nexus.android.ui.groups;

import android.content.Context;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import android.content.ClipData;
import android.graphics.Canvas;
import android.graphics.Point;
import androidx.core.view.ViewCompat;
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat.AccessibilityActionCompat;
import com.google.android.material.chip.ChipGroup;
import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;
import com.google.android.material.chip.Chip;
import com.nexus.android.R;
import com.nexus.core.dto.Group;
import com.nexus.core.present.GroupRun;
import java.util.ArrayList;
import java.util.List;

/** Groups with their actions (All on / All off / brightness) and live per-member results (design §18.3). */
public final class GroupsAdapter extends RecyclerView.Adapter<GroupsAdapter.Holder> {
    /** What the user can do on a group row. */
    public interface Listener {
        void onPower(Group group, boolean on);

        void onBrightness(GroupRow row);

        void onManage(Group group);

        /** A drop or an accessibility action: {@code target} is a group id or a {@link DropTarget} zone. */
        void onMove(List<String> deviceIds, String target);

        void onOpenDevice(String deviceId);
    }

    private static final int TYPE_GROUP = 0;
    private static final int TYPE_UNGROUPED = 1;
    private static final int TYPE_NEW = 2;

    private final Listener listener;
    private final DragAutoScroll scroll;
    private List<GroupRow> rows = new ArrayList<>();
    private List<Member> ungrouped = new ArrayList<>();
    private boolean zones;
    /** Admin: rename, delete, members and moving devices (ADR-0015). Controls are for everyone. */
    private boolean manage;

    GroupsAdapter(Listener listener, DragAutoScroll scroll) {
        this.listener = listener;
        this.scroll = scroll;
    }

    /** Synchronous (a handful of groups): results must show as soon as a member finishes. */
    void submit(Board board) {
        rows = new ArrayList<>(board.groups);
        ungrouped = board.ungrouped;
        zones = board.hasDevices;
        notifyDataSetChanged();
    }

    void setManage(boolean manage) {
        if (this.manage == manage) return;
        this.manage = manage;
        notifyDataSetChanged();
    }

    @Override
    public int getItemCount() {
        return rows.size() + (zones && manage ? 2 : 0);
    }

    @Override
    public int getItemViewType(int position) {
        if (position < rows.size()) return TYPE_GROUP;
        return position == rows.size() ? TYPE_UNGROUPED : TYPE_NEW;
    }

    @NonNull
    @Override
    public Holder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        int layout = viewType == TYPE_GROUP ? R.layout.item_group : R.layout.item_drop_zone;
        return new Holder(LayoutInflater.from(parent.getContext()).inflate(layout, parent, false));
    }

    @Override
    public void onBindViewHolder(@NonNull Holder h, int position) {
        h.itemView.setActivated(false);
        switch (getItemViewType(position)) {
            case TYPE_UNGROUPED:
                bindZone(h, R.string.groups_ungrouped, R.string.groups_ungrouped_hint, DropTarget.UNGROUPED, ungrouped);
                break;
            case TYPE_NEW:
                bindZone(h, R.string.groups_create, R.string.groups_new_hint, DropTarget.NEW_GROUP, new ArrayList<>());
                break;
            default:
                bindGroup(h, rows.get(position));
        }
    }

    private void bindZone(Holder h, int title, int hint, String target, List<Member> members) {
        h.title.setText(title);
        h.hint.setText(hint);
        h.hint.setVisibility(members.isEmpty() ? View.VISIBLE : View.GONE);
        bindChips(h.members, members, target);
        h.itemView.setOnDragListener(scroll.wrap(new DropListener(target, listener::onMove)));
    }

    private void bindGroup(Holder h, GroupRow row) {
        Context c = h.itemView.getContext();
        Group g = row.group;
        int n = g.deviceIds == null ? 0 : g.deviceIds.size();
        h.title.setText(g.name);
        h.subtitle.setText(c.getResources().getQuantityString(R.plurals.groups_count, n, n));
        boolean idle = !row.sending;
        h.on.setVisibility(row.actions.hasPower() && !row.creating ? View.VISIBLE : View.GONE);
        h.off.setVisibility(h.on.getVisibility());
        h.on.setEnabled(idle);
        h.off.setEnabled(idle);
        h.brightness.setVisibility(row.actions.hasBrightness() && !row.creating ? View.VISIBLE : View.GONE);
        h.brightness.setEnabled(idle);
        h.brightness.setText(c.getResources().getQuantityString(R.plurals.groups_brightness,
                row.actions.brightnessCount, row.actions.brightnessCount));
        h.manage.setVisibility(row.creating || !manage ? View.GONE : View.VISIBLE);
        h.on.setOnClickListener(v -> listener.onPower(g, true));
        h.off.setOnClickListener(v -> listener.onPower(g, false));
        h.brightness.setOnClickListener(v -> listener.onBrightness(row));
        h.manage.setOnClickListener(v -> listener.onManage(g));
        h.hint.setText(manage ? R.string.groups_member_hint : R.string.groups_member_none);
        h.hint.setVisibility(row.members.isEmpty() ? View.VISIBLE : View.GONE);
        bindChips(h.members, row.members, row.creating ? null : g.id);
        h.itemView.setOnDragListener(row.creating || !manage
                ? null : scroll.wrap(new DropListener(g.id, listener::onMove)));
        bindResults(h, c, row.run);
    }

    /** {@code current}: the section the chips are in; null for a group still being created (chips are inert). */
    private void bindChips(ChipGroup group, List<Member> members, String current) {
        group.removeAllViews();
        group.setVisibility(members.isEmpty() ? View.GONE : View.VISIBLE);
        for (Member m : members) {
            Chip chip = (Chip) LayoutInflater.from(group.getContext()).inflate(R.layout.item_member_chip, group, false);
            chip.setText(m.name);
            chip.setTag(m.id);
            group.addView(chip);
            if (current == null) {
                chip.setEnabled(false);
                continue;
            }
            chip.setOnClickListener(v -> listener.onOpenDevice(m.id));
            if (!manage) continue;
            chip.setOnLongClickListener(v -> startDrag(v, m.id));
            addActions(chip, m.id, current);
        }
    }

    private static boolean startDrag(View chip, String deviceId) {
        ClipData data = ClipData.newPlainText("", ""); // the payload travels as local state only
        return chip.startDragAndDrop(data, new LiftedShadow(chip), new DragPayload(List.of(deviceId)), 0);
    }

    /** The non-drag route (design §19.5). Android caps custom actions per view, so the two fixed ones go first. */
    private void addActions(Chip chip, String deviceId, String current) {
        Context c = chip.getContext();
        ViewCompat.replaceAccessibilityAction(chip, AccessibilityActionCompat.ACTION_LONG_CLICK,
                c.getString(R.string.groups_action_drag), null);
        if (!DropTarget.UNGROUPED.equals(current)) {
            addAction(chip, c.getString(R.string.groups_action_remove), deviceId, DropTarget.UNGROUPED);
        }
        addAction(chip, c.getString(R.string.groups_action_new), deviceId, DropTarget.NEW_GROUP);
        for (GroupRow row : rows) {
            if (row.creating || row.group.id.equals(current)) continue;
            addAction(chip, c.getString(R.string.groups_action_move, row.group.name), deviceId, row.group.id);
        }
    }

    private void addAction(Chip chip, String label, String deviceId, String target) {
        ViewCompat.addAccessibilityAction(chip, label, (v, args) -> {
            listener.onMove(List.of(deviceId), target);
            return true;
        });
    }

    /** The chip, slightly enlarged, under the finger. */
    private static final class LiftedShadow extends View.DragShadowBuilder {
        private static final float SCALE = 1.08f;

        LiftedShadow(View v) {
            super(v);
        }

        @Override
        public void onProvideShadowMetrics(Point size, Point touch) {
            View v = getView();
            size.set(Math.max(1, (int) (v.getWidth() * SCALE)), Math.max(1, (int) (v.getHeight() * SCALE)));
            touch.set(size.x / 2, size.y);
        }

        @Override
        public void onDrawShadow(Canvas canvas) {
            canvas.scale(SCALE, SCALE);
            getView().draw(canvas);
        }
    }

    private static void bindResults(Holder h, Context c, GroupRun run) {
        if (run == null) {
            h.summary.setVisibility(View.GONE);
            h.results.setVisibility(View.GONE);
            return;
        }
        h.summary.setVisibility(View.VISIBLE);
        h.summary.setText(run.summary());
        List<String> lines = new ArrayList<>();
        for (GroupRun.Member m : run.members()) lines.add(describe(c, run.capability(), m));
        h.results.setVisibility(lines.isEmpty() ? View.GONE : View.VISIBLE);
        h.results.setText(String.join("\n", lines));
    }

    /** One member's line: "Lamp: done", "Porch light: failed (device offline)", "Desk: skipped (read-only)". */
    static String describe(Context c, String capability, GroupRun.Member m) {
        switch (m.state) {
            case DONE:
                return c.getString(R.string.groups_result_done, m.name);
            case FAILED:
                return c.getString(R.string.groups_result_failed, m.name, m.detail);
            case SKIPPED:
                if ("no_capability".equals(m.detail)) return c.getString(R.string.groups_result_skipped_no_capability, m.name, capability);
                if ("read_only".equals(m.detail)) return c.getString(R.string.groups_result_skipped_read_only, m.name);
                return c.getString(R.string.groups_result_skipped_other, m.name);
            default:
                return c.getString(R.string.groups_result_waiting, m.name);
        }
    }

    public static final class Holder extends RecyclerView.ViewHolder {
        final TextView title;
        final TextView subtitle;
        final Chip on;
        final Chip off;
        final Chip brightness;
        final Chip manage;
        final TextView summary;
        final TextView results;

        final ChipGroup members;
        final TextView hint;

        Holder(View v) {
            super(v);
            members = v.findViewById(R.id.members);
            hint = v.findViewById(R.id.hint);
            title = v.findViewById(R.id.title);
            subtitle = v.findViewById(R.id.subtitle);
            on = v.findViewById(R.id.action_on);
            off = v.findViewById(R.id.action_off);
            brightness = v.findViewById(R.id.action_brightness);
            manage = v.findViewById(R.id.action_manage);
            summary = v.findViewById(R.id.summary);
            results = v.findViewById(R.id.results);
        }
    }
}
