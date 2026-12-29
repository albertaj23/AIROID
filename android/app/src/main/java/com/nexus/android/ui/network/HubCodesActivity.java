package com.nexus.android.ui.network;

import android.os.Bundle;
import android.view.View;
import android.widget.TextView;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.Secure;
import com.nexus.android.ui.Times;
import com.nexus.android.ui.TwoLineAdapter;
import com.nexus.core.dto.HubCode;
import com.nexus.core.dto.IssuedHubCode;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;

/** Hub owner › Hub codes. Secure window: a made code is shown here, once. */
public class HubCodesActivity extends BaseActivity {
    private HubCodesViewModel vm;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Secure.window(getWindow());
        setContentView(R.layout.activity_hub_codes);
        setupToolbar(R.string.hub_codes_title, true);
        bindConnectionBanner();
        vm = viewModel(HubCodesViewModel.class);

        RecyclerView list = findViewById(R.id.list);
        list.setLayoutManager(new LinearLayoutManager(this));
        TwoLineAdapter adapter = new TwoLineAdapter(item -> confirmRevoke((HubCode) item.payload));
        list.setAdapter(adapter);
        View empty = findViewById(R.id.empty);
        ZoneId zone = ZoneId.systemDefault();
        vm.codes().observe(this, codes -> {
            List<TwoLineAdapter.Item> items = new ArrayList<>();
            for (HubCode c : codes) {
                items.add(new TwoLineAdapter.Item(c.id,
                        getString(R.string.hub_codes_item, Times.dateTime(c.createdAt, zone)),
                        getString(R.string.hub_codes_expires, Times.dateTime(c.expiresAt, zone)), c));
            }
            adapter.submitList(items);
            empty.setVisibility(items.isEmpty() ? View.VISIBLE : View.GONE);
        });
        vm.issued().observe(this, this::renderIssued);
        SwipeRefreshLayout swipe = findViewById(R.id.swipe_refresh);
        swipe.setOnRefreshListener(vm::load);
        View make = findViewById(R.id.action);
        vm.busy().observe(this, b -> {
            swipe.setRefreshing(Boolean.TRUE.equals(b));
            make.setEnabled(!Boolean.TRUE.equals(b));
        });
        TextView error = findViewById(R.id.error);
        vm.error().observe(this, e -> {
            error.setVisibility(e == null ? View.GONE : View.VISIBLE);
            error.setText(e == null ? "" : e.resolve(this));
        });
        make.setOnClickListener(v -> vm.make());
        observeAccess(() -> make.setVisibility(isHubOwner() ? View.VISIBLE : View.GONE));
        vm.load();
    }

    private void renderIssued(IssuedHubCode code) {
        MadeCode.show(findViewById(R.id.made_code), code == null ? null : code.code,
                code == null ? null : getString(R.string.hub_codes_note,
                        Times.dateTime(code.expiresAt, ZoneId.systemDefault())));
    }

    private void confirmRevoke(HubCode c) {
        new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.hub_codes_revoke)
                .setMessage(R.string.hub_codes_revoke_confirm)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.hub_codes_revoke, (d, w) -> vm.revoke(c.id))
                .show();
    }
}
