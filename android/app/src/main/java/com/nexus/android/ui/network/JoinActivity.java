package com.nexus.android.ui.network;

import android.content.Intent;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.TextView;
import com.nexus.android.MainActivity;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.Secure;
import com.nexus.core.dto.JoinPreview;

/** Join a network: type the code, see whose network it is, confirm. */
public class JoinActivity extends BaseActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Secure.window(getWindow());
        setContentView(R.layout.activity_join);
        setupToolbar(R.string.join_title, true);
        bindConnectionBanner();
        JoinViewModel vm = viewModel(JoinViewModel.class);
        // The code field is not saved, so nothing previewed before a recreation still applies.
        vm.reset();

        TextView code = findViewById(R.id.join_code);
        View check = findViewById(R.id.join_check);
        View confirm = findViewById(R.id.join_confirm);
        View card = findViewById(R.id.join_preview);
        TextView error = findViewById(R.id.error);
        View progress = findViewById(R.id.progress);

        code.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {}

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {
                if (vm.preview().getValue() != null) vm.reset();
            }

            @Override
            public void afterTextChanged(Editable s) {}
        });
        check.setOnClickListener(v -> vm.preview(text(code)));
        code.setOnEditorActionListener((v, action, event) -> {
            if (action != EditorInfo.IME_ACTION_DONE) return false;
            vm.preview(text(code));
            return true;
        });
        confirm.setOnClickListener(v -> vm.join(text(code)));

        vm.preview().observe(this, p -> {
            card.setVisibility(p == null ? View.GONE : View.VISIBLE);
            check.setVisibility(p == null ? View.VISIBLE : View.GONE);
            if (p != null) show(p);
        });
        vm.busy().observe(this, b -> {
            boolean busy = Boolean.TRUE.equals(b);
            progress.setVisibility(busy ? View.VISIBLE : View.GONE);
            check.setEnabled(!busy);
            confirm.setEnabled(!busy);
        });
        vm.error().observe(this, e -> {
            error.setVisibility(e == null ? View.GONE : View.VISIBLE);
            error.setText(e == null ? "" : e.resolve(this));
        });
        vm.joined().observe(this, shot -> {
            if (shot == null || shot.take() == null) return;
            startActivity(new Intent(this, MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
            finish();
        });
    }

    private void show(JoinPreview p) {
        ((TextView) findViewById(R.id.join_network)).setText(p.networkName);
        ((TextView) findViewById(R.id.join_admins)).setText(p.admins == null || p.admins.isEmpty()
                ? getString(R.string.join_no_admins)
                : getString(R.string.join_admins, String.join(", ", p.admins)));
        ((TextView) findViewById(R.id.join_approval)).setText(Boolean.TRUE.equals(p.approveJoins)
                ? R.string.join_needs_approval : R.string.join_immediate);
    }
}
