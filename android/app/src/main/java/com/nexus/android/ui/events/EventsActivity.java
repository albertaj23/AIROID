package com.nexus.android.ui.events;

import android.app.AlertDialog;
import android.os.Bundle;
import android.view.View;
import android.widget.TextView;
import android.widget.Toast;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;
import com.google.android.material.button.MaterialButton;
import com.google.android.material.chip.ChipGroup;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.UiText;
import com.nexus.core.dto.EventRecord;
import com.nexus.core.present.ActivityFeed;
import com.nexus.core.present.ActivityRetry;
import com.nexus.core.present.ActivityWords;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.FormatStyle;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Activity (FR-LOG-04): what happened, newest first, in plain words and grouped by day. Repeated
 * changes fold into one line that opens to show each; failures offer "Try again" where the person
 * may control the device (FR-CMD-05).
 */
public class EventsActivity extends BaseActivity {
    private static final DateTimeFormatter TIME =
            DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withZone(ZoneId.systemDefault());

    private EventsViewModel vm;
    private ActivityAdapter adapter;
    private ChipGroup chips;
    private View chipsScroll;
    private TextView accessNote;
    private SwipeRefreshLayout swipe;
    private TextView emptyView;
    private View errorState;
    private MaterialButton loadMore;
    private List<ActivityFeed.Day> days = new ArrayList<>();
    private Set<String> opened = java.util.Collections.emptySet();
    private boolean allowed = true;
    private boolean hasMore;
    private String filter;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_events);
        setupToolbar(R.string.events_title, true);
        bindConnectionBanner();
        bindToNetwork(false);
        vm = viewModel(EventsViewModel.class);

        chipsScroll = findViewById(R.id.chips_scroll);
        chips = findViewById(R.id.chips);
        accessNote = findViewById(R.id.access_note);
        RecyclerView list = findViewById(R.id.events);
        list.setLayoutManager(new LinearLayoutManager(this));
        adapter = new ActivityAdapter(this, new ActivityAdapter.Callbacks() {
            @Override
            public void onToggle(String key) {
                vm.toggleOpen(key);
            }

            @Override
            public void onTryAgain(EventRecord event, ActivityRetry.Retry retry) {
                tryAgain(event, retry);
            }
        });
        list.setAdapter(adapter);
        emptyView = findViewById(R.id.empty);
        errorState = findViewById(R.id.error_state);
        loadMore = findViewById(R.id.load_more);
        swipe = findViewById(R.id.swipe_refresh);

        chips.setOnCheckedStateChangeListener((group, ids) -> {
            if (ids.isEmpty()) return; // one chip is always on
            vm.setFilter(categoryOf(ids.get(0)));
        });
        vm.filter().observe(this, f -> {
            filter = f;
            chips.check(chipIdOf(f));
            rebuildRows();
        });
        vm.days().observe(this, d -> {
            days = d == null ? new ArrayList<>() : d;
            rebuildRows();
        });
        vm.opened().observe(this, o -> {
            opened = o == null ? java.util.Collections.emptySet() : o;
            rebuildRows();
        });
        vm.allowed().observe(this, a -> {
            allowed = !Boolean.FALSE.equals(a);
            applyAllowed();
        });
        vm.hasMore().observe(this, more -> {
            hasMore = Boolean.TRUE.equals(more);
            loadMore.setVisibility(hasMore && allowed ? View.VISIBLE : View.GONE);
            rebuildRows();
        });
        vm.loading().observe(this, l -> {
            swipe.setRefreshing(Boolean.TRUE.equals(l));
            loadMore.setEnabled(!Boolean.TRUE.equals(l));
        });
        vm.failed().observe(this, f -> {
            errorState.setVisibility(Boolean.TRUE.equals(f) && allowed ? View.VISIBLE : View.GONE);
            rebuildRows();
        });
        vm.error().observe(this, shot -> {
            UiText m = shot == null ? null : shot.take();
            if (m != null) Toast.makeText(this, m.resolve(this), Toast.LENGTH_LONG).show();
        });
        vm.message().observe(this, shot -> {
            UiText m = shot == null ? null : shot.take();
            if (m != null) Toast.makeText(this, m.resolve(this), Toast.LENGTH_LONG).show();
        });
        swipe.setOnRefreshListener(vm::refresh);
        loadMore.setOnClickListener(v -> vm.loadMore());
        findViewById(R.id.retry_load).setOnClickListener(v -> vm.refresh());
        vm.start();
    }

    private static String categoryOf(int chipId) {
        if (chipId == R.id.chip_devices) return ActivityWords.DEVICE;
        if (chipId == R.id.chip_problems) return ActivityWords.PROBLEM;
        if (chipId == R.id.chip_people) return ActivityWords.PEOPLE;
        return null;
    }

    private static int chipIdOf(String category) {
        if (ActivityWords.DEVICE.equals(category)) return R.id.chip_devices;
        if (ActivityWords.PROBLEM.equals(category)) return R.id.chip_problems;
        if (ActivityWords.PEOPLE.equals(category)) return R.id.chip_people;
        return R.id.chip_all;
    }

    /** Hides the list and the way to load it while the network hides its activity, and says why. */
    private void applyAllowed() {
        chipsScroll.setVisibility(allowed ? View.VISIBLE : View.GONE);
        accessNote.setVisibility(allowed ? View.GONE : View.VISIBLE);
        swipe.setVisibility(allowed ? View.VISIBLE : View.GONE);
        loadMore.setVisibility(allowed && hasMore ? View.VISIBLE : View.GONE);
        if (!allowed) {
            errorState.setVisibility(View.GONE);
            emptyView.setVisibility(View.GONE);
        }
        rebuildRows();
    }

    private void rebuildRows() {
        List<ActivityAdapter.Row> rows = new ArrayList<>();
        if (allowed) {
            for (ActivityFeed.Day day : days) {
                rows.add(ActivityAdapter.Row.day(day.label));
                for (ActivityFeed.Line line : day.lines) rows.add(lineRow(line));
            }
        }
        adapter.submit(rows);
        boolean failed = errorState.getVisibility() == View.VISIBLE;
        boolean empty = allowed && rows.isEmpty() && !failed;
        emptyView.setVisibility(empty ? View.VISIBLE : View.GONE);
        if (empty) {
            emptyView.setText(filter == null ? R.string.events_empty
                    : hasMore ? R.string.activity_filtered_more : R.string.activity_filtered_empty);
        }
    }

    private ActivityAdapter.Row lineRow(ActivityFeed.Line line) {
        ActivityWords.Sentence s = vm.sentence(line.event);
        String folded = ActivityFeed.lineDetail(line);
        List<String> parts = new ArrayList<>();
        if (!s.detail.isEmpty()) parts.add(s.detail);
        if (folded != null) parts.add(folded);
        parts.add(when(line.event.timestamp));
        String subtitle = String.join(" \u00b7 ", parts);
        boolean open = opened.contains(line.key);
        List<String> changes = new ArrayList<>();
        if (open && line.events.size() > 1)
            for (EventRecord e : line.events) changes.add(vm.sentence(e).text + " \u00b7 " + when(e.timestamp));
        ActivityRetry.Retry retry = vm.retryFor(line.event);
        return ActivityAdapter.Row.line(line.key, s.text, subtitle, s.problem, open, line.event, retry, changes, techText(line.event));
    }

    private static String when(String timestamp) {
        try {
            return TIME.format(Instant.parse(timestamp));
        } catch (RuntimeException e) {
            return timestamp;
        }
    }

    /** The technical information, shown only under "Details". */
    private String techText(EventRecord e) {
        String info = "";
        if (e.payload != null && !e.payload.isEmpty()) {
            StringBuilder sb = new StringBuilder();
            for (Map.Entry<String, Object> kv : e.payload.entrySet()) {
                if (sb.length() > 0) sb.append(", ");
                sb.append(kv.getKey()).append('=').append(kv.getValue());
            }
            info = sb.toString();
        }
        return getString(R.string.activity_tech, e.type, e.id, e.timestamp,
                info.isEmpty() ? getString(R.string.activity_tech_none) : info);
    }

    /** Failed commands are sent again as a new command; an unlock asks first. */
    private void tryAgain(EventRecord event, ActivityRetry.Retry retry) {
        if (retry == null || event.deviceId == null) return;
        if (!retry.confirm()) {
            vm.send(event.deviceId, retry.request());
            return;
        }
        String known = vm.deviceName(event.deviceId);
        String name = known != null ? known : getString(R.string.activity_this_device);
        new AlertDialog.Builder(this)
                .setTitle(getString(R.string.activity_unlock_title, name))
                .setMessage(getString(R.string.activity_unlock_message, name))
                .setPositiveButton(R.string.activity_unlock_confirm, (dlg, w) -> vm.send(event.deviceId, retry.request()))
                .setNegativeButton(R.string.cancel, null)
                .show();
    }
}
