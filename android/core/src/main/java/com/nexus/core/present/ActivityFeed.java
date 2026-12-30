package com.nexus.core.present;

import com.nexus.core.dto.EventRecord;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;

/**
 * Turns the loaded events (newest first, as the hub returns them) into the Activity lines and days.
 * Ported from web/src/lib/activity/feed.ts. Neighbours only, so a new page or a live event never
 * regroups older lines.
 */
public final class ActivityFeed {
    /** A command and the state change it caused are this close (ms). */
    public static final long ECHO_MS = 5_000;
    /** Changes further apart than this (ms) are separate lines. */
    public static final long FOLD_GAP_MS = 60_000;

    private ActivityFeed() {}

    /** One line: the newest event supplies the words; more than one event is a fold. */
    public static final class Line {
        /** Stays the same when newer events join the line. */
        public String key;
        public EventRecord event;
        /** All events of the line, newest first. */
        public final List<EventRecord> events = new ArrayList<>();
        /** For "went offline": how long until it came back, when both are loaded. */
        public Long backAfterMs;

        Line(EventRecord e) {
            this.key = e.id;
            this.event = e;
            this.events.add(e);
        }
    }

    public static final class Day {
        public final LocalDate date;
        public final String label;
        public final List<Line> lines = new ArrayList<>();

        Day(LocalDate date, String label) {
            this.date = date;
            this.label = label;
        }
    }

    private static long at(EventRecord e) {
        return Instant.parse(e.timestamp).toEpochMilli();
    }

    private static LocalDate dayOf(long ms, ZoneId zone) {
        return Instant.ofEpochMilli(ms).atZone(zone).toLocalDate();
    }

    /** Drops what another line already says: the state a command caused, the edit behind a move. */
    public static List<EventRecord> withoutEchoes(List<EventRecord> events, Function<EventRecord, ActivityWords.Context> context) {
        Map<String, List<EventRecord>> commands = new HashMap<>();
        for (EventRecord e : events) {
            if (!"command.succeeded".equals(e.type) || e.deviceId == null) continue;
            commands.computeIfAbsent(e.deviceId, k -> new ArrayList<>()).add(e);
        }
        List<EventRecord> moves = new ArrayList<>();
        for (EventRecord e : events) if ("device.moved".equals(e.type)) moves.add(e);
        List<EventRecord> kept = new ArrayList<>();
        for (EventRecord e : events) {
            if ("device.updated".equals(e.type)) {
                boolean movedToo = moves.stream().anyMatch(m ->
                        Objects.equals(m.deviceId, e.deviceId)
                                && Objects.equals(actorId(m), actorId(e))
                                && Math.abs(at(m) - at(e)) <= ECHO_MS);
                if (!movedToo) kept.add(e);
                continue;
            }
            if (!"device.state_changed".equals(e.type) || e.deviceId == null) {
                kept.add(e);
                continue;
            }
            List<EventRecord> near = new ArrayList<>();
            for (EventRecord c : commands.getOrDefault(e.deviceId, List.of()))
                if (Math.abs(at(c) - at(e)) <= ECHO_MS) near.add(c);
            if (near.isEmpty()) {
                kept.add(e);
                continue;
            }
            List<ActivityWords.Change> changes = ActivityWords.stateChanges(e, context.apply(e));
            boolean echo = !changes.isEmpty() && changes.stream().allMatch(change -> near.stream().anyMatch(c ->
                    change.capability.equals(c.payload.get("capability"))
                            && Objects.equals(c.payload.get("value"), change.value)));
            if (!echo) kept.add(e);
        }
        return kept;
    }

    private static String actorId(EventRecord e) {
        return e.actor == null ? null : e.actor.id;
    }

    /** Whether `older` belongs on the same line as `newer`, its neighbour. */
    static boolean folds(EventRecord newer, EventRecord older, Function<EventRecord, ActivityWords.Context> context, ZoneId zone) {
        if (newer.deviceId == null || !newer.deviceId.equals(older.deviceId)) return false;
        if (!Objects.equals(actorId(newer), actorId(older))) return false;
        // A command without a name may be anyone's.
        if (newer.actor == null && ("command.succeeded".equals(newer.type) || "command.succeeded".equals(older.type)))
            return false;
        ActivityWords.Change a = ActivityWords.changeOf(newer, context.apply(newer));
        ActivityWords.Change b = ActivityWords.changeOf(older, context.apply(older));
        if (a == null || b == null || !a.capability.equals(b.capability)) return false;
        // On, off and unlocked each matter by themselves: only values someone slides through fold.
        if (a.value instanceof Boolean || b.value instanceof Boolean || ActivityWords.isLock(a.capability)) return false;
        long gap = at(newer) - at(older);
        return gap <= FOLD_GAP_MS && dayOf(at(newer), zone).equals(dayOf(at(older), zone));
    }

    /** Lines for events newest first. */
    public static List<Line> buildLines(List<EventRecord> events, Function<EventRecord, ActivityWords.Context> context, ZoneId zone) {
        List<Line> lines = new ArrayList<>();
        // The newer "came back" line of each device, waiting for its "went offline".
        Map<String, Line> back = new HashMap<>();
        Set<Line> absorbed = new HashSet<>();
        EventRecord previous = null;
        for (EventRecord e : withoutEchoes(events, context)) {
            Line last = lines.isEmpty() ? null : lines.get(lines.size() - 1);
            if (last != null && previous != null && folds(previous, e, context, zone)) {
                last.events.add(e);
                last.key = e.id;
                previous = e;
                continue;
            }
            Line line = new Line(e);
            if ("device.status_changed".equals(e.type) && e.deviceId != null) {
                Line later = back.remove(e.deviceId);
                String status = e.payload == null ? null : (String) e.payload.get("status");
                if ("online".equals(status)) {
                    back.put(e.deviceId, line);
                } else if ("offline".equals(status) && later != null
                        && dayOf(at(later.event), zone).equals(dayOf(at(e), zone))) {
                    line.backAfterMs = at(later.event) - at(e);
                    line.events.add(0, later.event);
                    absorbed.add(later);
                }
            }
            lines.add(line);
            previous = e;
        }
        lines.removeIf(absorbed::contains);
        return lines;
    }

    /** The lines whose words belong to a group ("device", "problem" or "people"); null means all. */
    public static List<Line> filter(List<Line> lines, String category, Function<EventRecord, ActivityWords.Context> context) {
        if (category == null) return lines;
        List<Line> out = new ArrayList<>();
        for (Line l : lines)
            if (ActivityWords.describe(l.event, context.apply(l.event)).categories.contains(category)) out.add(l);
        return out;
    }

    /** Lines grouped under their days, in order. */
    public static List<Day> groupDays(List<Line> lines, long nowMs, ZoneId zone) {
        List<Day> days = new ArrayList<>();
        for (Line line : lines) {
            long ms = at(line.event);
            LocalDate date = dayOf(ms, zone);
            Day last = days.isEmpty() ? null : days.get(days.size() - 1);
            if (last == null || !last.date.equals(date)) {
                last = new Day(date, dayLabel(ms, nowMs, zone));
                days.add(last);
            }
            last.lines.add(line);
        }
        return days;
    }

    /** "Today", "Yesterday", or "Monday 28 December" (with the year when it is not this one), in the person's zone. */
    public static String dayLabel(long ms, long nowMs, ZoneId zone) {
        LocalDate date = dayOf(ms, zone);
        LocalDate today = dayOf(nowMs, zone);
        if (date.equals(today)) return "Today";
        // By the calendar, not by 24 hours: a day with a clock change is 23 or 25 hours long.
        if (date.equals(today.minusDays(1))) return "Yesterday";
        boolean thisYear = date.getYear() == today.getYear();
        DateTimeFormatter f = DateTimeFormatter.ofPattern(thisYear ? "EEEE d MMMM" : "EEEE d MMMM yyyy", Locale.UK);
        return date.format(f);
    }

    /** "20 seconds", "14 minutes", "2 hours". */
    public static String spanText(long ms) {
        long s = Math.max(1, Math.round(ms / 1000.0));
        long n;
        String unit;
        if (s < 60) {
            n = s;
            unit = "second";
        } else if (s < 3600) {
            n = Math.round(s / 60.0);
            unit = "minute";
        } else {
            n = Math.round(s / 3600.0);
            unit = "hour";
        }
        return n + " " + unit + (n == 1 ? "" : "s");
    }

    /** The second line of a line that stands for more than one event; null otherwise. */
    public static String lineDetail(Line line) {
        if (line.backAfterMs != null) return "It came back after " + spanText(line.backAfterMs);
        if (line.events.size() < 2) return null;
        long span = at(line.events.get(0)) - at(line.events.get(line.events.size() - 1));
        return line.events.size() + " changes in " + spanText(span);
    }
}
