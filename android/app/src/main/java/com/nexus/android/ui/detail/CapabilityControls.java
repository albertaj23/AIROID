package com.nexus.android.ui.detail;

import android.content.Context;
import android.text.InputFilter;
import android.text.InputType;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.google.android.material.button.MaterialButton;
import com.google.android.material.chip.Chip;
import com.google.android.material.chip.ChipGroup;
import com.google.android.material.materialswitch.MaterialSwitch;
import com.google.android.material.slider.Slider;
import com.google.android.material.textfield.TextInputEditText;
import com.google.android.material.textfield.TextInputLayout;
import com.nexus.android.R;
import com.nexus.android.ui.DeviceUi;
import com.nexus.core.dto.Device;
import com.nexus.core.present.ControlSpec;
import com.nexus.core.present.DevicePresenter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * Controls generated from a device's capabilities (FR-UI-04/05): boolean → switch,
 * integer/number → slider (min/max/step/unit) or number field, enum → chips, string → text field
 * with Send, read-only → text, a type this client does not know → "unsupported" (never commanded,
 * forward compatibility). Views are rebuilt only when the capability list changes; state
 * updates rebind values in place without echoing a command back.
 */
final class CapabilityControls {
    interface Sender {
        void send(String capability, Object value);
    }

    private abstract static class Binding {
        final ControlSpec spec;
        final LinearLayout root;
        final TextView pending;

        Binding(Context ctx, ControlSpec spec) {
            this.spec = spec;
            root = new LinearLayout(ctx);
            root.setOrientation(LinearLayout.VERTICAL);
            int pad = dp(ctx, 8);
            root.setPadding(0, pad, 0, pad);
            root.setTag(spec.name);
            pending = new TextView(ctx);
            pending.setText(R.string.detail_pending);
            pending.setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_LabelSmall);
            pending.setVisibility(View.GONE);
        }

        abstract void update(Device d);

        TextView label(Context ctx) {
            TextView t = new TextView(ctx);
            t.setText(spec.label);
            t.setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_TitleSmall);
            return t;
        }
    }

    private final Context ctx;
    private final LinearLayout container;
    private final Sender sender;
    private final Map<String, Binding> bindings = new LinkedHashMap<>();
    private List<String> signature = new ArrayList<>();

    CapabilityControls(LinearLayout container, Sender sender) {
        this.ctx = container.getContext();
        this.container = container;
        this.sender = sender;
    }

    void bind(Device d, Set<String> sending) {
        if (d == null) return;
        List<ControlSpec> specs = ControlSpec.forCapabilities(d.capabilities);
        List<String> sig = new ArrayList<>();
        for (ControlSpec s : specs) sig.add(s.name + ":" + s.kind);
        if (!sig.equals(signature)) {
            signature = sig;
            container.removeAllViews();
            bindings.clear();
            for (ControlSpec s : specs) {
                Binding b = create(s);
                bindings.put(s.name, b);
                container.addView(b.root);
            }
        }
        for (Binding b : bindings.values()) {
            b.update(d);
            boolean busy = (sending != null && sending.contains(b.spec.name)) || DevicePresenter.isPending(d, b.spec.name);
            b.pending.setVisibility(busy ? View.VISIBLE : View.GONE);
        }
    }

    private Binding create(ControlSpec s) {
        switch (s.kind) {
            case SWITCH: return new SwitchBinding(s);
            case SLIDER: return new SliderBinding(s);
            case NUMBER_FIELD: return new FieldBinding(s, true);
            case CHIPS: return new ChipsBinding(s);
            case TEXT_FIELD: return new FieldBinding(s, false);
            case UNSUPPORTED: return new UnsupportedBinding(s);
            case READ_ONLY:
            default: return new ReadOnlyBinding(s);
        }
    }

    static int dp(Context ctx, int v) {
        return Math.round(v * ctx.getResources().getDisplayMetrics().density);
    }

    // ------------------------------------------------------------------ kinds

    private final class SwitchBinding extends Binding {
        final MaterialSwitch toggle;
        boolean binding;

        SwitchBinding(ControlSpec spec) {
            super(ctx, spec);
            toggle = new MaterialSwitch(ctx);
            toggle.setText(spec.label);
            toggle.setOnCheckedChangeListener((v, checked) -> {
                if (!binding) sender.send(spec.name, checked);
            });
            root.addView(toggle);
            root.addView(pending);
        }

        @Override
        void update(Device d) {
            Object v = DevicePresenter.displayValue(d, spec.name);
            binding = true;
            toggle.setChecked(Boolean.TRUE.equals(v));
            binding = false;
        }
    }

    private final class SliderBinding extends Binding {
        final Slider slider;
        final TextView value;
        boolean touching;

        SliderBinding(ControlSpec spec) {
            super(ctx, spec);
            LinearLayout header = new LinearLayout(ctx);
            header.setOrientation(LinearLayout.HORIZONTAL);
            TextView label = label(ctx);
            header.addView(label, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
            value = new TextView(ctx);
            header.addView(value);
            root.addView(header);
            slider = new Slider(ctx);
            slider.setValueFrom((float) spec.min);
            slider.setValueTo((float) spec.max);
            if (spec.step > 0) slider.setStepSize((float) spec.step);
            slider.setValue((float) spec.min);
            slider.setContentDescription(spec.label);
            slider.setLabelFormatter(v -> ControlSpec.format(spec.toValue(v), spec.unit));
            slider.addOnChangeListener((s, v, fromUser) -> {
                if (fromUser) value.setText(ControlSpec.format(spec.toValue(v), spec.unit));
            });
            slider.addOnSliderTouchListener(new Slider.OnSliderTouchListener() {
                @Override
                public void onStartTrackingTouch(Slider s) {
                    touching = true;
                }

                @Override
                public void onStopTrackingTouch(Slider s) {
                    touching = false;
                    sender.send(spec.name, spec.toValue(s.getValue()));
                }
            });
            root.addView(slider);
            root.addView(pending);
        }

        @Override
        void update(Device d) {
            Object v = DevicePresenter.displayValue(d, spec.name);
            value.setText(ControlSpec.format(v, spec.unit));
            if (!touching) slider.setValue((float) spec.sliderPosition(v));
        }
    }

    private final class ChipsBinding extends Binding {
        final ChipGroup group;
        boolean binding;

        ChipsBinding(ControlSpec spec) {
            super(ctx, spec);
            root.addView(label(ctx));
            group = new ChipGroup(ctx);
            group.setSingleSelection(true);
            group.setSelectionRequired(true);
            for (String option : spec.values) {
                Chip c = new Chip(ctx);
                c.setId(View.generateViewId());
                c.setText(option);
                c.setTag(option);
                c.setCheckable(true);
                c.setOnCheckedChangeListener((v, checked) -> {
                    if (checked && !binding) sender.send(spec.name, option);
                });
                group.addView(c);
            }
            root.addView(group);
            root.addView(pending);
        }

        @Override
        void update(Device d) {
            Object v = DevicePresenter.displayValue(d, spec.name);
            binding = true;
            for (int i = 0; i < group.getChildCount(); i++) {
                Chip c = (Chip) group.getChildAt(i);
                c.setChecked(Objects.equals(c.getTag(), v == null ? null : String.valueOf(v)));
            }
            binding = false;
        }
    }

    private final class FieldBinding extends Binding {
        final TextInputEditText input;
        final boolean numeric;

        FieldBinding(ControlSpec spec, boolean numeric) {
            super(ctx, spec);
            this.numeric = numeric;
            LinearLayout row = new LinearLayout(ctx);
            row.setOrientation(LinearLayout.HORIZONTAL);
            TextInputLayout layout = new TextInputLayout(ctx);
            layout.setHint(spec.label);
            input = new TextInputEditText(layout.getContext());
            input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
            if (numeric) {
                int type = InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_SIGNED;
                if (!spec.isInteger()) type |= InputType.TYPE_NUMBER_FLAG_DECIMAL;
                input.setInputType(type);
                if (spec.unit != null) layout.setSuffixText(spec.unit);
            } else {
                input.setInputType(InputType.TYPE_CLASS_TEXT);
                if (spec.maxLength > 0) {
                    input.setFilters(new InputFilter[] {new InputFilter.LengthFilter(spec.maxLength)});
                    layout.setCounterEnabled(true);
                    layout.setCounterMaxLength(spec.maxLength);
                }
            }
            layout.addView(input);
            row.addView(layout, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
            MaterialButton send = new MaterialButton(ctx);
            send.setText(R.string.detail_send);
            send.setOnClickListener(v -> submit());
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            lp.setMarginStart(dp(ctx, 8));
            row.addView(send, lp);
            root.addView(row);
            root.addView(pending);
        }

        private void submit() {
            String text = input.getText() == null ? "" : input.getText().toString();
            if (numeric) {
                Object n = spec.parseNumber(text);
                if (n != null) sender.send(spec.name, n);
            } else {
                sender.send(spec.name, text);
            }
        }

        @Override
        void update(Device d) {
            if (input.hasFocus()) return; // never overwrite what the user is typing
            Object v = DevicePresenter.displayValue(d, spec.name);
            input.setText(v == null ? "" : numeric ? ControlSpec.format(v, null) : String.valueOf(v));
        }
    }

    private final class ReadOnlyBinding extends Binding {
        final TextView value;

        ReadOnlyBinding(ControlSpec spec) {
            super(ctx, spec);
            root.addView(label(ctx));
            value = new TextView(ctx);
            value.setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_BodyLarge);
            root.addView(value);
            root.addView(pending);
        }

        @Override
        void update(Device d) {
            value.setText(DeviceUi.value(ctx, DevicePresenter.reported(d, spec.name), spec.unit));
        }
    }

    /** A capability type from a newer hub: shown with its name, never sent. */
    private final class UnsupportedBinding extends Binding {
        UnsupportedBinding(ControlSpec spec) {
            super(ctx, spec);
            root.addView(label(ctx));
            TextView note = new TextView(ctx);
            note.setText(spec.originalType == null
                    ? ctx.getString(R.string.detail_unsupported)
                    : ctx.getString(R.string.detail_unsupported_type, spec.originalType));
            note.setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_BodyMedium);
            note.setTag("unsupported");
            root.addView(note);
            root.addView(pending);
        }

        @Override
        void update(Device d) {}
    }
}
