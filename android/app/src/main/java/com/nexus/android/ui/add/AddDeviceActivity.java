package com.nexus.android.ui.add;

import com.nexus.android.ui.udp.RealDeviceActivity;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.TextView;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.DeviceUi;
import com.nexus.android.ui.detail.DeviceDetailActivity;
import com.nexus.android.ui.groups.GroupChoice;
import com.nexus.core.dto.SimulatorProfile;
import java.util.List;

/** Add a simulated device: pick a server profile, optionally rename, create. */
public class AddDeviceActivity extends BaseActivity {
    private List<SimulatorProfile> profiles;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_add_device);
        setupToolbar(R.string.add_title, true);
        AddDeviceViewModel vm = viewModel(AddDeviceViewModel.class);

        RadioGroup group = findViewById(R.id.profiles);
        TextView name = findViewById(R.id.name);
        TextView error = findViewById(R.id.error);
        View progress = findViewById(R.id.progress);
        View create = findViewById(R.id.create);

        group.setOnCheckedChangeListener((g, checkedId) -> {
            RadioButton b = g.findViewById(checkedId);
            if (b != null && profiles != null) name.setText(profiles.get((Integer) b.getTag()).defaultName);
        });
        vm.profiles().observe(this, list -> {
            profiles = list;
            group.removeAllViews();
            for (int i = 0; i < list.size(); i++) {
                SimulatorProfile p = list.get(i);
                RadioButton b = new RadioButton(this);
                b.setId(View.generateViewId());
                b.setTag(i);
                b.setText(getString(R.string.add_profile_item, p.defaultName, getString(DeviceUi.typeLabel(p.type))));
                group.addView(b);
            }
            if (!list.isEmpty()) ((RadioButton) group.getChildAt(0)).setChecked(true);
        });
        vm.busy().observe(this, busy -> {
            progress.setVisibility(Boolean.TRUE.equals(busy) ? View.VISIBLE : View.GONE);
            create.setEnabled(!Boolean.TRUE.equals(busy));
        });
        vm.error().observe(this, e -> {
            error.setVisibility(e == null ? View.GONE : View.VISIBLE);
            error.setText(e == null ? "" : e.resolve(this));
        });
        vm.created().observe(this, shot -> {
            String id = shot == null ? null : shot.take();
            if (id == null) return;
            startActivity(DeviceDetailActivity.intent(this, id));
            finish();
        });
        RadioGroup groupChoice = findViewById(R.id.group_choice);
        GroupChoice.bind(groupChoice, vm.groups(), null);
        create.setOnClickListener(v -> {
            RadioButton b = group.findViewById(group.getCheckedRadioButtonId());
            if (b == null || profiles == null) return;
            vm.create(profiles.get((Integer) b.getTag()), text(name), GroupChoice.selected(groupChoice));
        });
        View real = findViewById(R.id.add_real);
        real.setOnClickListener(v -> {
            startActivity(new Intent(this, RealDeviceActivity.class));
            finish();
        });
        bindToNetwork(true);
        observeAccess(() -> real.setVisibility(canManage() ? View.VISIBLE : View.GONE));
        vm.loadProfiles();
    }
}
