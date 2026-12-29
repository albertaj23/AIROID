package com.nexus.core.present;

import com.nexus.core.dto.Capability;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * How a capability is rendered on the device-detail screen (FR-UI-04/05). Only input hints from the
 * capability definition are used (min/max/step/unit, enum values, maxLength); the server still
 * validates every command (thin client, SRS §15.6).
 */
public final class ControlSpec {
    /** {@code UNSUPPORTED}: a capability type this client does not know (forward compatibility). */
    public enum Kind { SWITCH, SLIDER, NUMBER_FIELD, CHIPS, TEXT_FIELD, READ_ONLY, UNSUPPORTED }

    public final String name;
    public final String label;
    public final Kind kind;
    public final String type;
    public final double min;
    public final double max;
    /** 0 means continuous. */
    public final double step;
    public final String unit;
    public final List<String> values;
    /** 0 means no limit. */
    public final int maxLength;
    /** For {@link Kind#UNSUPPORTED}: the type the hub sent, or null. */
    public final String originalType;

    private ControlSpec(Capability c, Kind kind, double min, double max, double step) {
        this.name = c.name;
        this.label = c.label != null && !c.label.trim().isEmpty() ? c.label : c.name;
        this.kind = kind;
        this.type = c.type;
        this.min = min;
        this.max = max;
        this.step = step;
        this.unit = c.unit;
        this.values = c.values == null ? Collections.emptyList() : Collections.unmodifiableList(new ArrayList<>(c.values));
        this.maxLength = c.maxLength == null ? 0 : c.maxLength;
        this.originalType = kind == Kind.UNSUPPORTED ? (c.originalType != null ? c.originalType : c.type) : null;
    }

    public static ControlSpec of(Capability c) {
        boolean writable = c.writable == null || c.writable;
        String type = c.type == null ? "" : c.type;
        if (!c.isSupported()) return new ControlSpec(c, Kind.UNSUPPORTED, 0, 0, 0); // never commanded
        if (!writable) return new ControlSpec(c, Kind.READ_ONLY, 0, 0, 0);
        switch (type) {
            case "boolean":
                return new ControlSpec(c, Kind.SWITCH, 0, 0, 0);
            case "integer":
            case "number": {
                boolean integer = type.equals("integer");
                double step = c.step != null && c.step > 0 ? c.step : (integer ? 1 : 0);
                if (c.min == null || c.max == null || c.max <= c.min) {
                    return new ControlSpec(c, Kind.NUMBER_FIELD, c.min == null ? Double.NaN : c.min,
                            c.max == null ? Double.NaN : c.max, step);
                }
                // A slider needs (max - min) to be a whole number of steps; otherwise go continuous.
                if (step > 0) {
                    double n = (c.max - c.min) / step;
                    if (Math.abs(n - Math.rint(n)) > 1e-6) step = integer ? 1 : 0;
                    if (integer && Math.abs((c.max - c.min) - Math.rint(c.max - c.min)) > 1e-6) step = 0;
                }
                return new ControlSpec(c, Kind.SLIDER, c.min, c.max, step);
            }
            case "enum":
                return new ControlSpec(c, Kind.CHIPS, 0, 0, 0);
            case "string":
                return new ControlSpec(c, Kind.TEXT_FIELD, 0, 0, 0);
            default:
                return new ControlSpec(c, Kind.UNSUPPORTED, 0, 0, 0);
        }
    }

    public boolean isInteger() {
        return "integer".equals(type);
    }

    /** Clamps to [min, max] and snaps to the step grid, for a slider position (never sent as-is). */
    public double sliderPosition(Object value) {
        double v = value instanceof Number ? ((Number) value).doubleValue() : min;
        if (Double.isNaN(v)) v = min;
        v = Math.max(min, Math.min(max, v));
        if (step > 0) v = min + Math.rint((v - min) / step) * step;
        return Math.max(min, Math.min(max, v));
    }

    /** The JSON value to send for a slider/number position: a Long for integers. */
    public Object toValue(double position) {
        if (isInteger()) return Math.round(position);
        if (step > 0) {
            // Remove floating noise from the step grid (e.g. 0.30000000000000004 -> 0.3).
            int scale = Math.max(0, BigDecimal.valueOf(step).stripTrailingZeros().scale());
            return BigDecimal.valueOf(position).setScale(scale, RoundingMode.HALF_UP).doubleValue();
        }
        return position;
    }

    /** Parses a number typed into a NUMBER_FIELD, or null when it is not a number. */
    public Object parseNumber(String text) {
        if (text == null) return null;
        String t = text.trim();
        if (t.isEmpty()) return null;
        try {
            if (isInteger()) return Long.parseLong(t);
            return Double.parseDouble(t);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** A value for display: integers without ".0", plus the unit. */
    public static String format(Object value, String unit) {
        if (value == null) return "—";
        String s;
        if (value instanceof Double || value instanceof Float) {
            double d = ((Number) value).doubleValue();
            s = d == Math.rint(d) && !Double.isInfinite(d) ? String.valueOf((long) d) : String.valueOf(d);
        } else {
            s = String.valueOf(value);
        }
        return unit == null || unit.isEmpty() ? s : s + " " + unit;
    }

    public static List<ControlSpec> forCapabilities(List<Capability> caps) {
        List<ControlSpec> out = new ArrayList<>();
        if (caps != null) for (Capability c : caps) if (c != null && c.name != null) out.add(of(c));
        return out;
    }
}
