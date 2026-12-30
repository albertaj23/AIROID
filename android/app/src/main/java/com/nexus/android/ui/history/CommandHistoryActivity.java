package com.nexus.android.ui.history;

import android.content.Context;
import android.content.Intent;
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
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.DeviceStore;
import com.nexus.core.dto.Device;
import com.nexus.core.present.ActivityAccessRules;
import com.nexus.core.present.ControlSpec;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.FormatStyle;
import java.util.ArrayList;
import java.util.List;

/** A device's command history: what was sent, its outcome and the server's error message. */
public class CommandHistoryActivity extends BaseActivity {
    static final String EXTRA_ID = "deviceId";
    private static final DateTimeFormatter TIME =
            DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM).withZone(ZoneId.systemDefault());

    public static Intent intent(Context context, String deviceId) {
        return new Intent(context, CommandHistoryActivity.class).putExtra(EXTRA_ID, deviceId);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_command_history);
        setupToolbar(R.string.history_title, true);
        bindConnectionBanner();
        bindToNetwork(false);
        String deviceId = getIntent().getStringExtra(EXTRA_ID);
        repository().store().observe(this, s -> {
            Device d = s == null ? null : s.device(deviceId);
            if (d != null && getSupportActionBar() != null) getSupportActionBar().setSubtitle(d.name);
        });
        // Command history is activity: it closes at once if its network starts hiding activity.
        repository().hiddenActivityNetworks().observe(this, hidden -> {
            DeviceStore.Snapshot s = repository().store().getValue();
            Device d = s == null ? null : s.device(deviceId);
            if (!ActivityAccessRules.allowed(d == null ? null : d.networkId, hidden)) {
                Toast.makeText(this, R.string.activity_history_hidden, Toast.LENGTH_LONG).show();
                finish();
            }
        });
        CommandHistoryViewModel vm = viewModel(CommandHistoryViewModel.class);

        RecyclerView list = findViewById(R.id.history);
        list.setLayoutManager(new LinearLayoutManager(this));
        TwoLineAdapter adapter = new TwoLineAdapter(null);
        list.setAdapter(adapter);
        View empty = findViewById(R.id.empty);
        View loadMore = findViewById(R.id.load_more);
        SwipeRefreshLayout swipe = findViewById(R.id.swipe_refresh);

        vm.items().observe(this, commands -> {
            List<TwoLineAdapter.Item> items = new ArrayList<>();
            for (CommandRecord c : commands) items.add(new TwoLineAdapter.Item(c.id, title(c), subtitle(c), c));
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
        vm.init(deviceId);
    }

    private String title(CommandRecord c) {
        if (c.request == null) return c.id;
        if ("toggle".equals(c.request.type)) return getString(R.string.history_toggle, c.request.capability);
        return getString(R.string.history_set, c.request.capability, ControlSpec.format(c.request.value, null));
    }

    private static String subtitle(CommandRecord c) {
        String when;
        try {
            when = TIME.format(Instant.parse(c.createdAt));
        } catch (RuntimeException ex) {
            when = String.valueOf(c.createdAt);
        }
        StringBuilder sb = new StringBuilder().append(c.status).append(" · ").append(when);
        if (c.error != null && c.error.message != null) sb.append('\n').append(c.error.message);
        return sb.toString();
    }
}
