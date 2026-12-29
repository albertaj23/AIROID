package com.nexus.android.ui.events;

import android.os.Bundle;
import android.view.View;
import android.widget.Toast;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.TwoLineAdapter;
import com.nexus.android.ui.UiText;
import com.nexus.core.dto.EventRecord;
import com.nexus.core.present.EventText;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.FormatStyle;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** The event log, newest first, with "Load more" (FR-LOG-04). */
public class EventsActivity extends BaseActivity {
    private static final DateTimeFormatter TIME =
            DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM).withZone(ZoneId.systemDefault());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_events);
        setupToolbar(R.string.events_title, true);
        bindConnectionBanner();
        bindToNetwork(false);
        EventsViewModel vm = viewModel(EventsViewModel.class);

        RecyclerView list = findViewById(R.id.events);
        list.setLayoutManager(new LinearLayoutManager(this));
        TwoLineAdapter adapter = new TwoLineAdapter(null);
        list.setAdapter(adapter);
        View empty = findViewById(R.id.empty);
        View loadMore = findViewById(R.id.load_more);
        SwipeRefreshLayout swipe = findViewById(R.id.swipe_refresh);

        vm.items().observe(this, events -> {
            List<TwoLineAdapter.Item> items = new ArrayList<>();
            for (EventRecord e : events) items.add(new TwoLineAdapter.Item(e.id, title(vm, e), subtitle(e), e));
            adapter.submitList(items);
            empty.setVisibility(items.isEmpty() ? View.VISIBLE : View.GONE);
        });
        vm.hasMore().observe(this, more -> loadMore.setVisibility(Boolean.TRUE.equals(more) ? View.VISIBLE : View.GONE));
        vm.loading().observe(this, l -> {
            swipe.setRefreshing(Boolean.TRUE.equals(l));
            loadMore.setEnabled(!Boolean.TRUE.equals(l));
        });
        vm.error().observe(this, shot -> {
            UiText m = shot == null ? null : shot.take();
            if (m != null) Toast.makeText(this, m.resolve(this), Toast.LENGTH_LONG).show();
        });
        swipe.setOnRefreshListener(vm::refresh);
        loadMore.setOnClickListener(v -> vm.loadMore());
        vm.start();
    }

    private static String title(EventsViewModel vm, EventRecord e) {
        String moved = EventText.describe(e, vm::deviceName, vm::groupName);
        if (moved != null) return moved; // "Hall light moved from Kitchen to Living room"
        String device = vm.deviceName(e.deviceId);
        return device == null ? e.type : e.type + " · " + device;
    }

    private static String subtitle(EventRecord e) {
        String when;
        try {
            when = TIME.format(Instant.parse(e.timestamp));
        } catch (RuntimeException ex) {
            when = e.timestamp;
        }
        StringBuilder sb = new StringBuilder(when);
        if (EventText.DEVICE_MOVED.equals(e.type)) return sb.toString(); // the title already says it
        if (e.payload != null && !e.payload.isEmpty()) {
            sb.append('\n');
            int n = 0;
            for (Map.Entry<String, Object> kv : e.payload.entrySet()) {
                if (n++ > 0) sb.append(", ");
                sb.append(kv.getKey()).append('=').append(kv.getValue());
            }
        }
        return sb.toString();
    }
}
