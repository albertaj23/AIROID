package com.nexus.core.present;

import static org.assertj.core.api.Assertions.assertThat;

import com.nexus.core.dto.Actor;
import com.nexus.core.dto.Capability;
import com.nexus.core.dto.EventRecord;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** Port of web/tests/unit/activityFeed.test.ts: folding, echoes, offline and back, and days. */
class ActivityFeedTest {
    private static final ZoneId LONDON = ZoneId.of("Europe/London");
    private static final long T0 = Instant.parse("2026-12-30T12:00:00Z").toEpochMilli();
    private static final Actor PRIYA = actor("usr_1", "priya");
    private static final Actor SAM = actor("usr_2", "sam");

    private static int n;

    private static Actor actor(String id, String name) {
        Actor a = new Actor();
        a.id = id;
        a.username = name;
        return a;
    }

    private static Capability cap(String name, String type, boolean writable) {
        Capability c = new Capability();
        c.name = name;
        c.type = type;
        c.writable = writable;
        if ("integer".equals(type)) {
            c.min = 0.0;
            c.max = 100.0;
        }
        return c;
    }

    private static final List<Capability> CAPS = List.of(cap("power", "boolean", true), cap("brightness", "integer", true));

    private static ActivityWords.Context context(EventRecord e) {
        ActivityWords.Context c = new ActivityWords.Context();
        c.deviceName = "Lamp";
        c.capabilities = CAPS;
        return c;
    }

    private static EventRecord ev(long seconds, String type, String deviceId, Actor actor, Map<String, Object> payload) {
        EventRecord e = new EventRecord();
        e.id = String.format("evt_%05d", 10_000 + ++n);
        e.type = type;
        e.deviceId = deviceId;
        e.actor = actor;
        e.payload = payload;
        e.timestamp = Instant.ofEpochMilli(T0 + seconds * 1000).toString();
        return e;
    }

    /** A command.succeeded for brightness by Priya at device dev_a, unless told otherwise. */
    private static EventRecord ev(long seconds, Object value) {
        return ev(seconds, "command.succeeded", "dev_a", PRIYA, Map.of("capability", "brightness", "value", value));
    }

    private static List<Integer> sizes(List<EventRecord> events) {
        List<Integer> out = new ArrayList<>();
        for (ActivityFeed.Line l : ActivityFeed.buildLines(events, ActivityFeedTest::context, LONDON)) out.add(l.events.size());
        return out;
    }

    @Test
    @DisplayName("[FR-LOG-04] makes one line of quick changes, with the newest as its words")
    void foldsQuickChanges() {
        List<EventRecord> events = List.of(ev(20, 70.0), ev(12, 64.0), ev(0, 52.0));
        List<ActivityFeed.Line> lines = ActivityFeed.buildLines(events, ActivityFeedTest::context, LONDON);
        assertThat(lines).hasSize(1);
        assertThat(lines.get(0).event.payload.get("value")).isEqualTo(70.0);
        assertThat(ActivityFeed.lineDetail(lines.get(0))).isEqualTo("3 changes in 20 seconds");
    }

    @Test
    @DisplayName("[FR-LOG-04] never folds across people, devices, capabilities or a long pause")
    void neverFoldsAcrossPeopleDevicesOrPauses() {
        assertThat(sizes(List.of(ev(10, 50.0), ev(0, "command.succeeded", "dev_a", SAM, Map.of("capability", "brightness", "value", 50.0))))).containsExactly(1, 1);
        assertThat(sizes(List.of(ev(10, 50.0), ev(0, "command.succeeded", "dev_b", PRIYA, Map.of("capability", "brightness", "value", 50.0))))).containsExactly(1, 1);
        assertThat(sizes(List.of(ev(10, 50.0), ev(0, "command.succeeded", "dev_a", PRIYA, Map.of("capability", "power", "value", true))))).containsExactly(1, 1);
        assertThat(sizes(List.of(ev(200, 50.0), ev(0, 50.0)))).containsExactly(1, 1);
        assertThat(sizes(List.of(ev(20, 50.0), ev(10, "command.succeeded", "dev_b", PRIYA, Map.of("capability", "brightness", "value", 50.0)), ev(0, 50.0)))).containsExactly(1, 1, 1);
    }

    @Test
    @DisplayName("[FR-LOG-04] never folds on, off or a lock: an unlock is not hidden behind the lock after it")
    void neverFoldsOnOffOrLock() {
        assertThat(sizes(List.of(
                ev(9, "command.succeeded", "dev_a", PRIYA, Map.of("capability", "locked", "value", true)),
                ev(0, "command.succeeded", "dev_a", PRIYA, Map.of("capability", "locked", "value", false)))))
                .containsExactly(1, 1);
        assertThat(sizes(List.of(
                ev(9, "command.succeeded", "dev_a", PRIYA, Map.of("capability", "lock_state", "value", "locked")),
                ev(0, "command.succeeded", "dev_a", PRIYA, Map.of("capability", "lock_state", "value", "unlocked")))))
                .containsExactly(1, 1);
        assertThat(sizes(List.of(
                ev(9, "command.succeeded", "dev_a", PRIYA, Map.of("capability", "power", "value", false)),
                ev(0, "command.succeeded", "dev_a", PRIYA, Map.of("capability", "power", "value", true)))))
                .containsExactly(1, 1);
    }

    @Test
    @DisplayName("[FR-LOG-04] never folds a failure")
    void neverFoldsFailures() {
        EventRecord failed = ev(5, "command.failed", "dev_a", PRIYA,
                Map.of("capability", "brightness", "value", 60.0, "error", Map.of("code", "ADAPTER_TIMEOUT")));
        assertThat(sizes(List.of(ev(10, 50.0), failed, ev(0, 50.0)))).containsExactly(1, 1, 1);
        EventRecord twin = ev(5, "command.failed", "dev_a", PRIYA,
                Map.of("capability", "brightness", "value", 60.0, "error", Map.of("code", "ADAPTER_TIMEOUT")));
        assertThat(sizes(List.of(failed, twin))).containsExactly(1, 1);
    }

    @Test
    @DisplayName("[FR-LOG-04] never folds across midnight")
    void neverFoldsAcrossMidnight() {
        // 2026-12-31 00:00 in London is 12 hours after the test's 12:00 UTC start.
        long midnight = 12 * 3600;
        assertThat(sizes(List.of(ev(midnight + 5, 50.0), ev(midnight - 5, 50.0)))).containsExactly(1, 1);
    }

    @Test
    @DisplayName("[FR-LOG-04] does not guess that unnamed commands came from one person")
    void unnamedCommandsDoNotFold() {
        assertThat(sizes(List.of(
                ev(5, "command.succeeded", "dev_a", null, Map.of("capability", "brightness", "value", 50.0)),
                ev(0, "command.succeeded", "dev_a", null, Map.of("capability", "brightness", "value", 50.0)))))
                .containsExactly(1, 1);
    }

    @Test
    @DisplayName("[FR-LOG-04] keeps older lines as they were when a live event or an older page arrives")
    void olderLinesStayPut() {
        List<EventRecord> page = List.of(ev(200, 50.0), ev(190, 50.0), ev(10, 50.0), ev(0, 50.0));
        List<ActivityFeed.Line> before = ActivityFeed.buildLines(page, ActivityFeedTest::context, LONDON);
        List<EventRecord> withLive = new ArrayList<>();
        withLive.add(ev(205, 50.0));
        withLive.addAll(page);
        List<ActivityFeed.Line> live = ActivityFeed.buildLines(withLive, ActivityFeedTest::context, LONDON);
        assertThat(live).extracting(l -> l.key).containsExactlyElementsOf(before.stream().map(l -> l.key).toList());
        assertThat(live).extracting(l -> l.events.size()).containsExactly(3, 2);
        List<EventRecord> withOlder = new ArrayList<>(page);
        withOlder.add(ev(-10, 50.0));
        List<ActivityFeed.Line> older = ActivityFeed.buildLines(withOlder, ActivityFeedTest::context, LONDON);
        assertThat(older.get(0).key).isEqualTo(before.get(0).key);
        assertThat(older.get(0).events).isEqualTo(before.get(0).events);
        assertThat(older.get(1).events.subList(0, 2)).isEqualTo(before.get(1).events.subList(0, 2));
    }

    @Test
    @DisplayName("[FR-LOG-04] drops the echo of a command, whichever way round they were logged")
    void dropsEcho() {
        EventRecord command = ev(10, 70.0);
        EventRecord change = change(10, Map.of("brightness", 70.0));
        assertThat(sizes(List.of(change, command))).containsExactly(1);
        assertThat(sizes(List.of(command, change))).containsExactly(1);
    }

    @Test
    @DisplayName("[FR-LOG-04] drops the edit that is only the other half of a move")
    void dropsMoveEdit() {
        EventRecord moved = ev(10, "device.moved", "dev_a", PRIYA, Map.of("toGroupId", "grp_1"));
        EventRecord near = ev(10, "device.updated", "dev_a", PRIYA, Map.of());
        EventRecord far = ev(100, "device.updated", "dev_a", PRIYA, Map.of());
        assertThat(ActivityFeed.buildLines(List.of(near, moved), ActivityFeedTest::context, LONDON)).hasSize(1);
        assertThat(ActivityFeed.buildLines(List.of(far, moved), ActivityFeedTest::context, LONDON)).hasSize(2);
    }

    @Test
    @DisplayName("[FR-LOG-04] keeps a different value, another device, or a later change at the device")
    void keepsDifferentChanges() {
        assertThat(sizes(List.of(change(10, Map.of("brightness", 20.0)), ev(9, 70.0)))).containsExactly(1, 1);
        assertThat(sizes(List.of(change(100, Map.of("brightness", 70.0)), ev(0, 70.0)))).containsExactly(1, 1);
    }

    private static EventRecord change(long seconds, Map<String, Object> values) {
        return ev(seconds, "device.state_changed", "dev_a", null,
                Map.of("changed", List.copyOf(values.keySet()), "values", values));
    }

    @Test
    @DisplayName("[FR-LOG-04] a device that went and came back is one line saying how long it was away")
    void offlineAndBack() {
        List<EventRecord> events = List.of(status(14 * 60, "online"), status(0, "offline"));
        List<ActivityFeed.Line> lines = ActivityFeed.buildLines(events, ActivityFeedTest::context, LONDON);
        assertThat(lines).hasSize(1);
        assertThat(lines.get(0).event.payload.get("status")).isEqualTo("offline");
        assertThat(ActivityFeed.lineDetail(lines.get(0))).isEqualTo("It came back after 14 minutes");
    }

    @Test
    @DisplayName("[FR-LOG-04] a device that came back another day stays two lines")
    void offlineAndBackOtherDay() {
        assertThat(sizes(List.of(status(86_400, "online"), status(0, "offline")))).containsExactly(1, 1);
    }

    private static EventRecord status(long seconds, String s) {
        return ev(seconds, "device.status_changed", "dev_a", null, Map.of("status", s));
    }

    private static String label(String iso, String now) {
        return ActivityFeed.dayLabel(Instant.parse(iso).toEpochMilli(), Instant.parse(now).toEpochMilli(), LONDON);
    }

    @Test
    @DisplayName("[FR-LOG-04] days are the person's own calendar days: Today, Yesterday, then weekday and date")
    void dayLabels() {
        String now = "2026-12-30T12:00:00Z";
        assertThat(label("2026-12-30T00:00:00Z", now)).isEqualTo("Today");
        assertThat(label("2026-12-29T23:59:00Z", now)).isEqualTo("Yesterday");
        assertThat(label("2026-12-28T10:00:00Z", now)).isEqualTo("Monday 28 December");
        assertThat(label("2025-12-28T10:00:00Z", now)).isEqualTo("Sunday 28 December 2025");
    }

    @Test
    @DisplayName("[FR-LOG-04] day labels are right across a clock change")
    void dayLabelsAcrossClockChange() {
        // Clocks went back on 25 October 2026: that day was 25 hours long.
        assertThat(label("2026-10-25T00:30:00+01:00", "2026-10-26T00:15:00Z")).isEqualTo("Yesterday");
        // And forward on 29 March 2026: 23 hours.
        assertThat(label("2026-03-28T23:30:00Z", "2026-03-30T00:15:00+01:00")).isEqualTo("Saturday 28 March");
    }

    @Test
    @DisplayName("[FR-LOG-04] groups lines under their day, in order")
    void groupsByDay() {
        List<ActivityFeed.Line> lines = ActivityFeed.buildLines(List.of(ev(0, 50.0), ev(-86_400, 50.0)), ActivityFeedTest::context, LONDON);
        List<ActivityFeed.Day> days = ActivityFeed.groupDays(lines, T0, LONDON);
        assertThat(days).extracting(d -> d.label).containsExactly("Today", "Yesterday");
        assertThat(days).extracting(d -> d.lines.size()).containsExactly(1, 1);
    }

    @Test
    @DisplayName("[FR-LOG-04] words a span of time")
    void spans() {
        assertThat(ActivityFeed.spanText(200)).isEqualTo("1 second");
        assertThat(ActivityFeed.spanText(20_000)).isEqualTo("20 seconds");
        assertThat(ActivityFeed.spanText(60_000)).isEqualTo("1 minute");
        assertThat(ActivityFeed.spanText(7_200_000)).isEqualTo("2 hours");
    }

    @Test
    @DisplayName("[FR-LOG-04] filters lines by group: devices, problems, people")
    void filtersByGroup() {
        List<ActivityFeed.Line> lines = ActivityFeed.buildLines(
                List.of(ev(0, "command.failed", "dev_a", PRIYA, Map.of("capability", "power", "value", true, "error", Map.of("code", "TIMEOUT"))),
                        ev(500, "device.status_changed", "dev_a", null, Map.of("status", "online"))),
                ActivityFeedTest::context, LONDON);
        assertThat(ActivityFeed.filter(lines, ActivityWords.PROBLEM, ActivityFeedTest::context)).hasSize(1);
        assertThat(ActivityFeed.filter(lines, ActivityWords.PEOPLE, ActivityFeedTest::context)).hasSize(1);
        assertThat(ActivityFeed.filter(lines, null, ActivityFeedTest::context)).hasSize(2);
    }
}
