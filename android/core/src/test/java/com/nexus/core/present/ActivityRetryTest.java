package com.nexus.core.present;

import static org.assertj.core.api.Assertions.assertThat;

import com.nexus.core.dto.Capability;
import com.nexus.core.dto.CommandRequest;
import com.nexus.core.dto.EventRecord;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** Port of the retry rules in web/src/lib/activity/retry.ts (FR-CMD-05). */
class ActivityRetryTest {
    private static Capability cap(String name, String type, boolean writable) {
        Capability c = new Capability();
        c.name = name;
        c.type = type;
        c.writable = writable;
        if ("integer".equals(type)) {
            c.min = 0.0;
            c.max = 100.0;
        }
        if ("enum".equals(type)) c.values = List.of("cool", "heat");
        return c;
    }

    private static final List<Capability> NOW = List.of(
            cap("power", "boolean", true),
            cap("brightness", "integer", true),
            cap("mode", "enum", true),
            cap("locked", "boolean", true),
            cap("power_w", "number", false));

    private static EventRecord failed(String code, Map<String, Object> payload) {
        EventRecord e = new EventRecord();
        e.id = "evt_1";
        e.type = "command.failed";
        e.deviceId = "dev_a";
        e.payload = new java.util.HashMap<>(payload);
        e.payload.put("error", Map.of("code", code));
        return e;
    }

    @Test
    @DisplayName("[FR-CMD-05] a transient failure of a set is sent again as a new set")
    void setAgain() {
        ActivityRetry.Retry r = ActivityRetry.retryFor(
                failed("ADAPTER_TIMEOUT", Map.of("commandType", "set", "capability", "brightness", "value", 70.0)), NOW);
        assertThat(r).isNotNull();
        assertThat(r.confirm()).isFalse();
        assertThat(r.request().type).isEqualTo("set");
        assertThat(r.request().capability).isEqualTo("brightness");
        assertThat(r.request().value).isEqualTo(70L);
        assertThat(r.request().idempotencyKey).as("a new command gets its own key when sent").isNull();
    }

    @Test
    @DisplayName("[FR-CMD-05] a toggle is sent again as a toggle, except on a lock")
    void toggleAgain() {
        ActivityRetry.Retry r = ActivityRetry.retryFor(failed("DEVICE_OFFLINE", Map.of("commandType", "toggle", "capability", "power")), NOW);
        assertThat(r.request().type).isEqualTo("toggle");
        assertThat(r.confirm()).isFalse();
        assertThat(ActivityRetry.retryFor(failed("DEVICE_OFFLINE", Map.of("commandType", "toggle", "capability", "locked")), NOW)).isNull();
    }

    @Test
    @DisplayName("[FR-CMD-05] an unlock asks first; a lock does not")
    void unlockAsksFirst() {
        ActivityRetry.Retry unlock = ActivityRetry.retryFor(
                failed("ADAPTER_TIMEOUT", Map.of("commandType", "set", "capability", "locked", "value", false)), NOW);
        assertThat(unlock.confirm()).isTrue();
        ActivityRetry.Retry lock = ActivityRetry.retryFor(
                failed("ADAPTER_TIMEOUT", Map.of("commandType", "set", "capability", "locked", "value", true)), NOW);
        assertThat(lock.confirm()).isFalse();
    }

    @Test
    @DisplayName("[FR-CMD-05] refusals and bad values are never offered again")
    void refusalsAreNotRetried() {
        Map<String, Object> set = Map.of("commandType", "set", "capability", "brightness", "value", 70.0);
        assertThat(ActivityRetry.retryFor(failed("FORBIDDEN", set), NOW)).isNull();
        assertThat(ActivityRetry.retryFor(failed("VALIDATION_FAILED", set), NOW)).isNull();
        assertThat(ActivityRetry.retryFor(failed("VALUE_OUT_OF_RANGE", set), NOW)).isNull();
        assertThat(ActivityRetry.retryFor(failed("CAPABILITY_READ_ONLY", set), NOW)).isNull();
        assertThat(ActivityRetry.retryFor(failed("NOT_FOUND", set), NOW)).isNull();
    }

    @Test
    @DisplayName("[FR-CMD-05] nothing is offered for a device the person cannot control now")
    void needsControlNow() {
        Map<String, Object> set = Map.of("commandType", "set", "capability", "brightness", "value", 70.0);
        assertThat(ActivityRetry.retryFor(failed("ADAPTER_TIMEOUT", set), null)).isNull();
        assertThat(ActivityRetry.retryFor(failed("ADAPTER_TIMEOUT", set), List.of())).isNull();
        assertThat(ActivityRetry.retryFor(failed("ADAPTER_TIMEOUT",
                Map.of("commandType", "set", "capability", "power_w", "value", 3.0)), NOW)).isNull();
        assertThat(ActivityRetry.retryFor(failed("ADAPTER_TIMEOUT",
                Map.of("commandType", "set", "capability", "mode", "value", "fan")), NOW)).isNull();
    }

    @Test
    @DisplayName("[FR-CMD-05] an enum value that is still allowed is sent again")
    void enumAgain() {
        ActivityRetry.Retry r = ActivityRetry.retryFor(
                failed("ADAPTER_ERROR", Map.of("commandType", "set", "capability", "mode", "value", "heat")), NOW);
        assertThat(r.request().value).isEqualTo("heat");
    }

    @Test
    @DisplayName("[FR-CMD-05] a timed out command counts as a timeout")
    void timedOut() {
        EventRecord e = failed("ADAPTER_TIMEOUT", Map.of("commandType", "set", "capability", "brightness", "value", 70.0));
        e.payload.remove("error");
        e.payload.put("status", "timed_out");
        assertThat(ActivityRetry.retryFor(e, NOW)).isNotNull();
    }

    @Test
    @DisplayName("[FR-CMD-05] successes and other events are never retried")
    void onlyFailures() {
        EventRecord ok = failed("ADAPTER_TIMEOUT", Map.of("commandType", "set", "capability", "brightness", "value", 70.0));
        ok.type = "command.succeeded";
        assertThat(ActivityRetry.retryFor(ok, NOW)).isNull();
        EventRecord noDevice = failed("ADAPTER_TIMEOUT", Map.of("commandType", "set", "capability", "brightness", "value", 70.0));
        noDevice.deviceId = null;
        assertThat(ActivityRetry.retryFor(noDevice, NOW)).isNull();
    }
}
