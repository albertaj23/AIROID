package com.nexus.android.ui.discovery;

import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.widget.Toast;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.google.android.material.textfield.TextInputEditText;
import com.google.android.material.textfield.TextInputLayout;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.TwoLineAdapter;
import com.nexus.android.ui.UiText;
import com.nexus.core.dto.DiscoveryCandidate;
import java.util.ArrayList;
import java.util.List;

/** Discovery: scan, then approve (with an optional new name) or reject pending candidates. */
public class DiscoveryActivity extends BaseActivity {
    private DiscoveryViewModel vm;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_discovery);
        setupToolbar(R.string.discovery_title, true);
        bindConnectionBanner();
        bindToNetwork(true);
        vm = viewModel(DiscoveryViewModel.class);

        RecyclerView list = findViewById(R.id.candidates);
        list.setLayoutManager(new LinearLayoutManager(this));
        TwoLineAdapter adapter = new TwoLineAdapter(item -> onCandidate((DiscoveryCandidate) item.payload));
        list.setAdapter(adapter);
        View empty = findViewById(R.id.empty);
        View scan = findViewById(R.id.scan);
        SwipeRefreshLayout swipe = findViewById(R.id.swipe_refresh);

        vm.items().observe(this, candidates -> {
            List<TwoLineAdapter.Item> items = new ArrayList<>();
            for (DiscoveryCandidate c : candidates) {
                String sub = getString(R.string.discovery_item, c.type, c.source, c.status);
                items.add(new TwoLineAdapter.Item(c.id, c.name, sub, c));
            }
            adapter.submitList(items);
            empty.setVisibility(items.isEmpty() ? View.VISIBLE : View.GONE);
        });
        vm.busy().observe(this, b -> {
            swipe.setRefreshing(Boolean.TRUE.equals(b));
            scan.setEnabled(!Boolean.TRUE.equals(b));
        });
        vm.message().observe(this, shot -> {
            UiText m = shot == null ? null : shot.take();
            if (m != null) Toast.makeText(this, m.resolve(this), Toast.LENGTH_LONG).show();
        });
        swipe.setOnRefreshListener(vm::refresh);
        scan.setOnClickListener(v -> vm.scan());
        vm.start();
    }

    /** Only pending candidates can be decided (FR-DISC-05). */
    private void onCandidate(DiscoveryCandidate c) {
        if (!"pending".equals(c.status)) return;
        TextInputLayout layout = new TextInputLayout(this);
        layout.setHint(R.string.add_name);
        int pad = Math.round(16 * getResources().getDisplayMetrics().density);
        layout.setPadding(pad, pad / 2, pad, 0);
        TextInputEditText name = new TextInputEditText(layout.getContext());
        name.setInputType(InputType.TYPE_CLASS_TEXT);
        name.setText(c.name);
        layout.addView(name);
        new MaterialAlertDialogBuilder(this)
                .setTitle(getString(R.string.discovery_approve_title, c.name))
                .setView(layout)
                .setNeutralButton(R.string.discovery_reject, (d, w) -> vm.reject(c))
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.discovery_approve, (d, w) -> {
                    String typed = text(name).trim();
                    vm.approve(c, typed.equals(c.name) ? null : typed);
                })
                .show();
    }
}
