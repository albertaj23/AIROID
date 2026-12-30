package com.nexus.core.present;

import com.nexus.core.dto.Capability;
import com.nexus.core.dto.CommandRequest;
import com.nexus.core.dto.EventRecord;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Whether a failed command can be sent again from Activity, and whether that needs the person's
 * confirmation first. Ported from web/src/lib/activity/retry.ts. The hub still decides whether it
 * is allowed.
 */
public final class ActivityRetry {
    /** Failures that asking again can get past. A refusal or a bad value would only repeat. */
    private static final Set<String> TRANSIENT = Set.of(
            "ADAPTER_TIMEOUT", "TIMEOUT", "DEVICE_OFFLINE", "ADAPTER_UNAVAILABLE", "ADAPTER_ERROR", "INTERNAL", "RATE_LIMITED");

    private ActivityRetry() {}

    /** The request to send again; {@code confirm} when it may open a lock. */
    public record Retry(CommandRequest request, boolean confirm) {}

    /**
     * {@code capabilities} are the device's now; null or empty means the person cannot control it
     * (so nothing is offered).
     */
    public static Retry retryFor(EventRecord e, List<Capability> capabilities) {
        if (!"command.failed".equals(e.type) || e.deviceId == null || e.payload == null) return null;
        Map<String, Object> p = e.payload;
        String code = ActivityWords.errorCode(p);
        if (code == null && "timed_out".equals(p.get("status"))) code = "TIMEOUT";
        if (code == null || !TRANSIENT.contains(code)) return null;
        Capability cap = null;
        if (capabilities != null)
            for (Capability c : capabilities) if (c.name != null && c.name.equals(p.get("capability"))) cap = c;
        if (cap == null || !cap.isSupported() || !Boolean.TRUE.equals(cap.writable)) return null;
        if ("toggle".equals(p.get("commandType"))) {
            // Toggling a lock again could open it, whatever the person meant the first time.
            if (!"boolean".equals(cap.type) || ActivityWords.isLock(cap.name)) return null;
            return new Retry(CommandRequest.toggle(cap.name), false);
        }
        Object value = p.get("value");
        if (!"set".equals(p.get("commandType")) || !fits(cap, value)) return null;
        Object sent = "integer".equals(cap.type) && value instanceof Double d ? (Object) (long) Math.round(d) : value;
        return new Retry(CommandRequest.set(cap.name, sent), mayUnlock(cap.name, value));
    }

    private static boolean fits(Capability cap, Object value) {
        switch (cap.type == null ? "" : cap.type) {
            case "boolean":
                return value instanceof Boolean;
            case "integer":
            case "number":
                return value instanceof Number n
                        && cap.min != null && cap.max != null
                        && n.doubleValue() >= cap.min && n.doubleValue() <= cap.max;
            case "enum":
                return value instanceof String s && cap.values != null && cap.values.contains(s);
            case "string":
                return value instanceof String;
            default:
                return false;
        }
    }

    /** Anything on a lock that is not plainly locking it counts as unlocking. */
    private static boolean mayUnlock(String capability, Object value) {
        if (!ActivityWords.isLock(capability)) return false;
        return !(Boolean.TRUE.equals(value) || "locked".equals(value) || "lock".equals(value));
    }
}
