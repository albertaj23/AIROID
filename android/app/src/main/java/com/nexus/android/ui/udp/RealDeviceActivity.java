package com.nexus.android.ui.udp;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.widget.ImageView;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.TextView;
import android.widget.Toast;
import com.google.android.material.textfield.MaterialAutoCompleteTextView;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.Clip;
import com.nexus.android.ui.DeviceUi;
import com.nexus.android.ui.detail.DeviceDetailActivity;
import com.nexus.core.dto.UdpDeviceCredentials;
import com.nexus.core.present.DevicePresenter;
import com.nexus.core.present.ProvisioningString;
import com.nexus.core.present.QrCode;
import java.util.List;

/**
 * Admin: "Add a real device" and its one-time credentials (ADR-0013); with {@link #rotate} the
 * same credentials view after issuing a new key.
 */
public class RealDeviceActivity extends BaseActivity {
    static final String EXTRA_ROTATE = "rotateDeviceId";
    private static final int QR_PIXELS = 720;

    private RealDeviceViewModel vm;
    private List<String> types;

    public static Intent rotate(Context context, String deviceId) {
        return new Intent(context, RealDeviceActivity.class).putExtra(EXTRA_ROTATE, deviceId);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_real_device);
        String rotateId = getIntent().getStringExtra(EXTRA_ROTATE);
        setupToolbar(rotateId == null ? R.string.udp_title : R.string.udp_new_key_title, true);
        bindConnectionBanner();
        bindToNetwork(true);
        vm = viewModel(RealDeviceViewModel.class);
        // Recreated after the process was killed: the key is gone, and rotating again unasked would
        // cut off a device that may already have it.
        if (rotateId != null && savedInstanceState != null && !vm.rotateRequested()) {
            finish();
            return;
        }

        types = DevicePresenter.DEVICE_TYPES;
        MaterialAutoCompleteTextView type = findViewById(R.id.udp_type);
        String[] labels = new String[types.size()];
        for (int i = 0; i < types.size(); i++) labels[i] = getString(DeviceUi.typeLabel(types.get(i)));
        type.setSimpleItems(labels);
        if (savedInstanceState == null) type.setText(labels[0], false);

        TextView error = findViewById(R.id.error);
        View progress = findViewById(R.id.progress);
        View create = findViewById(R.id.udp_create);
        vm.error().observe(this, e -> {
            error.setVisibility(e == null ? View.GONE : View.VISIBLE);
            error.setText(e == null ? "" : e.resolve(this));
        });
        vm.busy().observe(this, b -> {
            progress.setVisibility(Boolean.TRUE.equals(b) ? View.VISIBLE : View.GONE);
            create.setEnabled(!Boolean.TRUE.equals(b) && canSubmit());
        });
        vm.options().observe(this, o -> {
            bindOptions(o);
            create.setEnabled(!Boolean.TRUE.equals(vm.busy().getValue()) && canSubmit());
        });
        vm.credentials().observe(this, this::showCredentials);
        create.setOnClickListener(v -> {
            int index = java.util.Arrays.asList(labels).indexOf(text(type));
            RadioGroup via = findViewById(R.id.udp_via);
            vm.create(text(findViewById(R.id.udp_name)), types.get(Math.max(0, index)),
                    via.getCheckedRadioButtonId() == R.id.udp_via_relay ? "relay" : "direct");
        });
        findViewById(R.id.udp_done).setOnClickListener(v -> finish());

        if (rotateId != null) {
            findViewById(R.id.udp_form).setVisibility(View.GONE);
            vm.rotate(rotateId);
        } else {
            vm.load();
        }
    }

    private boolean canSubmit() {
        RealDeviceViewModel.Options o = vm.options().getValue();
        return o != null && (o.direct || o.relay);
    }

    private void bindOptions(RealDeviceViewModel.Options o) {
        RadioGroup via = findViewById(R.id.udp_via);
        RadioButton direct = findViewById(R.id.udp_via_direct);
        RadioButton relay = findViewById(R.id.udp_via_relay);
        direct.setEnabled(o.direct);
        relay.setEnabled(o.relay);
        int checked = via.getCheckedRadioButtonId();
        boolean valid = (checked == R.id.udp_via_direct && o.direct) || (checked == R.id.udp_via_relay && o.relay);
        if (!valid) {
            if (o.direct) via.check(R.id.udp_via_direct);
            else if (o.relay) via.check(R.id.udp_via_relay);
            else via.clearCheck();
        }
        TextView hint = findViewById(R.id.udp_via_hint);
        hint.setText(!o.direct && !o.relay ? R.string.udp_disabled
                : o.registering ? R.string.udp_relay_registering : R.string.udp_direct_hint);
    }

    /** Shown from memory only; the window is marked secure so it stays out of screenshots and recents. */
    private void showCredentials(UdpDeviceCredentials c) {
        if (c == null) return;
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        findViewById(R.id.udp_form).setVisibility(View.GONE);
        findViewById(R.id.udp_credentials).setVisibility(View.VISIBLE);
        String line = ProvisioningString.of(c);
        ((TextView) findViewById(R.id.udp_cred_id)).setText(c.device.id);
        ((TextView) findViewById(R.id.udp_cred_key)).setText(c.key);
        boolean relay = "relay".equals(c.connect.mode);
        String connect = getString(R.string.udp_detail_mode, getString(relay ? R.string.udp_relay : R.string.udp_direct))
                + "\n" + getString(R.string.udp_detail_address, c.connect.host, c.connect.port);
        if (relay) connect += "\n" + getString(R.string.udp_detail_hub_id, c.connect.hubId);
        ((TextView) findViewById(R.id.udp_cred_connect)).setText(connect);
        ((TextView) findViewById(R.id.udp_cred_line)).setText(line);
        ((ImageView) findViewById(R.id.udp_qr)).setImageBitmap(qr(line));
        findViewById(R.id.udp_copy_line).setOnClickListener(v -> copy(line));
        findViewById(R.id.udp_copy_key).setOnClickListener(v -> copy(c.key));
        findViewById(R.id.udp_share).setOnClickListener(v -> startActivity(Intent.createChooser(
                new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, line), null)));
        View open = findViewById(R.id.udp_open);
        open.setVisibility(getIntent().hasExtra(EXTRA_ROTATE) ? View.GONE : View.VISIBLE);
        open.setOnClickListener(v -> {
            startActivity(DeviceDetailActivity.intent(this, c.device.id));
            finish();
        });
    }

    private void copy(String value) {
        Clip.copySensitive(this, getString(R.string.udp_provisioning), value);
        Toast.makeText(this, R.string.udp_copied, Toast.LENGTH_SHORT).show();
    }

    /** Always dark on white with a quiet zone, whatever the theme, so cameras can read it. */
    private static Bitmap qr(String text) {
        boolean[][] modules = QrCode.encode(text);
        int cells = modules.length + 8;
        int scale = Math.max(1, QR_PIXELS / cells);
        int side = cells * scale;
        int[] pixels = new int[side * side];
        for (int y = 0; y < side; y++) {
            for (int x = 0; x < side; x++) {
                int mx = x / scale - 4;
                int my = y / scale - 4;
                boolean dark = mx >= 0 && my >= 0 && mx < modules.length && my < modules.length && modules[my][mx];
                pixels[y * side + x] = dark ? Color.BLACK : Color.WHITE;
            }
        }
        return Bitmap.createBitmap(pixels, side, side, Bitmap.Config.ARGB_8888);
    }
}
