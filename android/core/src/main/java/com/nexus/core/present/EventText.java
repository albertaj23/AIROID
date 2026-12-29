package com.nexus.core.present;

import com.nexus.core.dto.EventRecord;
import java.util.function.Function;

/** Human text for events that need more than their type (contract 1.3.0). Unknown types return null. */
public final class EventText {
    public static final String DEVICE_MOVED = "device.moved";

    private EventText() {}

    /**
     * The sentence for a {@code device.moved} event, or null for any other type. With every name
     * known: "Hall light moved from Kitchen to Living room" ("moved out of Kitchen" / "moved into
     * Living room" when only one side is a group); otherwise "Hall light moved between groups".
     *
     * @param deviceName the device's current name, or null (removed)
     * @param groupName  a group's name by id, or null (deleted or unknown)
     */
    public static String describe(EventRecord e, Function<String, String> deviceName, Function<String, String> groupName) {
        if (e == null || !DEVICE_MOVED.equals(e.type)) return null;
        String device = e.deviceId == null ? null : deviceName.apply(e.deviceId);
        String subject = device == null || device.isBlank() ? "A device" : device;
        String from = payloadId(e, "fromGroupId");
        String to = payloadId(e, "toGroupId");
        String fromName = from == null ? null : groupName.apply(from);
        String toName = to == null ? null : groupName.apply(to);
        boolean fromKnown = from == null || fromName != null; // null id = was ungrouped
        boolean toKnown = to == null || toName != null;
        if (fromKnown && toKnown) {
            if (fromName != null && toName != null) return subject + " moved from " + fromName + " to " + toName;
            if (toName != null) return subject + " moved into " + toName;
            if (fromName != null) return subject + " moved out of " + fromName;
        }
        return subject + " moved between groups";
    }

    private static String payloadId(EventRecord e, String key) {
        Object v = e.payload == null ? null : e.payload.get(key);
        return v instanceof String s && !s.isEmpty() ? s : null;
    }
}
