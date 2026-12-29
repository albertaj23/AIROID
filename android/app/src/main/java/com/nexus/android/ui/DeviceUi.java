package com.nexus.android.ui;

import android.content.Context;
import android.content.res.ColorStateList;
import android.view.View;
import androidx.annotation.StringRes;
import androidx.core.content.ContextCompat;
import com.nexus.android.R;
import com.nexus.core.dto.Capability;
import com.nexus.core.dto.Device;
import com.nexus.core.present.ControlSpec;
import com.nexus.core.present.DevicePresenter;
import java.util.ArrayList;
import java.util.List;

/** Small view helpers shared by the device screens. */
public final class DeviceUi {
    private DeviceUi() {}

    @StringRes
    public static int typeLabel(String type) {
        if (type == null) return R.string.type_generic;
        switch (type) {
            case "light": return R.string.type_light;
            case "switch": return R.string.type_switch;
            case "plug": return R.string.type_plug;
            case "sensor": return R.string.type_sensor;
            case "thermostat": return R.string.type_thermostat;
            case "speaker": return R.string.type_speaker;
            default: return R.string.type_generic;
        }
    }

    @StringRes
    public static int statusLabel(String status) {
        if ("online".equals(status)) return R.string.status_online;
        if ("offline".equals(status)) return R.string.status_offline;
        return R.string.status_unknown;
    }

    /** Tints a {@code status_dot} view for the device status. */
    public static void tintStatus(View dot, String status) {
        int color;
        if ("online".equals(status)) color = R.color.status_online;
        else if ("offline".equals(status)) color = R.color.status_offline;
        else color = R.color.status_unknown;
        dot.setBackgroundTintList(ColorStateList.valueOf(ContextCompat.getColor(dot.getContext(), color)));
        dot.setContentDescription(dot.getContext().getString(statusLabel(status)));
    }

    /** "Power: On · Brightness: 40 %" — the first few reported values. */
    public static String summary(Context context, Device d) {
        List<String> parts = new ArrayList<>();
        if (d.capabilities != null) {
            for (Capability c : d.capabilities) {
                if (parts.size() == 3) break;
                Object v = DevicePresenter.reported(d, c.name);
                if (v == null) continue;
                String label = c.label != null ? c.label : c.name;
                parts.add(label + ": " + value(context, v, c.unit));
            }
        }
        return String.join(" · ", parts);
    }

    /** A reported value for display; booleans as On/Off. */
    public static String value(Context context, Object v, String unit) {
        if (v instanceof Boolean) return context.getString((Boolean) v ? R.string.on : R.string.off);
        return ControlSpec.format(v, unit);
    }
}
