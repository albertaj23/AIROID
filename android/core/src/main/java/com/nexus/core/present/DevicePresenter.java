package com.nexus.core.present;

import com.nexus.core.dto.Device;
import com.nexus.core.dto.Group;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/** Display helpers for devices: pending detection and the grouped device list (FR-UI-03/04). */
public final class DevicePresenter {
    private DevicePresenter() {}

    /** Device types in contract order (contracts DeviceType); used for sections and the edit form. */
    public static final List<String> DEVICE_TYPES = Collections.unmodifiableList(List.of(
            "light", "switch", "plug", "sensor", "thermostat", "speaker", "generic"));

    /** The reported value of a capability, or null. */
    public static Object reported(Device d, String capability) {
        return d == null || d.state == null || d.state.reported == null ? null : d.state.reported.get(capability);
    }

    /**
     * True while the server holds a desired value the device has not confirmed (ADR-0004: desired vs
     * reported). Purely a display of server state; no local prediction.
     */
    public static boolean isPending(Device d, String capability) {
        if (d == null || d.state == null || d.state.desired == null) return false;
        if (!d.state.desired.containsKey(capability)) return false;
        Object desired = d.state.desired.get(capability);
        Object reported = d.state.reported == null ? null : d.state.reported.get(capability);
        return !sameValue(desired, reported);
    }

    /** The value to show for a capability: the desired one while pending, else the reported one. */
    public static Object displayValue(Device d, String capability) {
        if (isPending(d, capability)) return d.state.desired.get(capability);
        return reported(d, capability);
    }

    static boolean sameValue(Object a, Object b) {
        if (a instanceof Number && b instanceof Number) {
            return Double.compare(((Number) a).doubleValue(), ((Number) b).doubleValue()) == 0;
        }
        return Objects.equals(a, b);
    }

    /** A row of the device list: either a section header or a device. */
    public static final class Row {
        public final String header; // non-null for a header row
        public final Device device; // non-null for a device row

        private Row(String header, Device device) {
            this.header = header;
            this.device = device;
        }

        public boolean isHeader() {
            return header != null;
        }

        public String key() {
            return isHeader() ? "h:" + header : "d:" + device.id;
        }
    }

    /** The type used for behaviour: a type this contract version does not know counts as generic. */
    public static String effectiveType(Device d) {
        return d == null || d.type == null || !DEVICE_TYPES.contains(d.type) ? "generic" : d.type;
    }

    /** True when the hub sent a device type this client does not know (shown as sent, e.g. "door"). */
    public static boolean isUnknownType(Device d) {
        return d != null && d.type != null && !DEVICE_TYPES.contains(d.type);
    }

    /**
     * Devices sectioned by category (type) in contract order, each section in the store's
     * registration order. A device type from a newer hub goes in the generic section (forward
     * compatibility, as on the web); the device keeps its original {@code type} string for display. {@code groupId} filters to that group's members (null = all).
     */
    public static List<Row> rows(List<Device> devices, Map<String, Group> groups, String groupId) {
        Map<String, List<Device>> byType = new LinkedHashMap<>();
        for (String t : DEVICE_TYPES) byType.put(t, new ArrayList<>());
        Group filter = groupId == null || groups == null ? null : groups.get(groupId);
        for (Device d : devices) {
            if (groupId != null) {
                boolean member = (d.groupIds != null && d.groupIds.contains(groupId))
                        || (filter != null && filter.deviceIds != null && filter.deviceIds.contains(d.id));
                if (!member) continue;
            }
            byType.get(effectiveType(d)).add(d);
        }
        List<Row> rows = new ArrayList<>();
        for (Map.Entry<String, List<Device>> e : byType.entrySet()) {
            if (e.getValue().isEmpty()) continue;
            rows.add(new Row(e.getKey(), null));
            for (Device d : e.getValue()) rows.add(new Row(null, d));
        }
        return rows;
    }
}
