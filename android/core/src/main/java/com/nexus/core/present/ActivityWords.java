package com.nexus.core.present;

import com.nexus.core.dto.Capability;
import com.nexus.core.dto.EventRecord;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * The words for one activity event. Ported from web/src/lib/activity/sentence.ts; the wording is
 * fixed by contracts/fixtures/activity/cases.json, which the web and Android tests both run.
 * Change the table and both clients together.
 */
public final class ActivityWords {
    public static final String DEVICE = "device";
    public static final String PROBLEM = "problem";
    public static final String PEOPLE = "people";

    private static final Pattern LOCK = Pattern.compile("lock", Pattern.CASE_INSENSITIVE);
    private static final String NOT_KNOWN_WHO = "It isn\u2019t known who";
    private static final String CHANGED_AT_DEVICE = "Changed at the device, not from the app";

    private ActivityWords() {}

    /** What is known around the event: names and capabilities from the current device and group lists. */
    public static final class Context {
        public String deviceName;
        public List<Capability> capabilities = List.of();
        /** The device's current room. */
        public String room;
        /** Room names by group id, for moves. */
        public Map<String, String> rooms = Map.of();
        /** Command events were not loaded, so a state change cannot be called the device's own. */
        public boolean alone;
    }

    /** The words for one event: the sentence, its second line, and the groups it belongs to. */
    public static final class Sentence {
        public final String text;
        /** The second line; may be empty. */
        public final String detail;
        /** Any of DEVICE, PROBLEM, PEOPLE, in that order. */
        public final List<String> categories;
        public final boolean problem;

        Sentence(String text, String detail, List<String> categories, boolean problem) {
            this.text = text;
            this.detail = detail;
            this.categories = categories;
            this.problem = problem;
        }
    }

    /** One value change that a line, or a fold of lines, is about. Value is Boolean, Number or String. */
    public static final class Change {
        public final String capability;
        public final Object value;

        public Change(String capability, Object value) {
            this.capability = capability;
            this.value = value;
        }
    }

    private record Part(String text, boolean actor) {}

    public static Sentence describe(EventRecord e, Context ctx) {
        Map<String, Object> p = e.payload == null ? Map.of() : e.payload;
        String who = e.actor == null ? null : e.actor.username;
        String name = ctx.deviceName != null ? ctx.deviceName
                : str(p.get("name")) != null ? str(p.get("name"))
                : e.deviceId != null ? "a removed device" : "a device";
        Part d = new Part(name, false);
        String room = ctx.room == null ? "" : ctx.room;
        switch (e.type == null ? "" : e.type) {
            case "device.registered":
                return finish(e, did(who, "added", "was added", d), room, false);
            case "discovery.approved":
                return finish(e, did(who, "added", "was added", d), "Found on your network", false);
            case "device.updated":
                return finish(e, did(who, "edited", "was edited", d), room, false);
            case "device.removed":
                return finish(e, did(who, "removed", "was removed", d), "", false);
            case "device.moved":
                return moved(e, p, who, d, ctx);
            case "device.state_changed":
                return stateChanged(e, p, who, d, room, ctx);
            case "device.status_changed":
                return status(e, p, d, room);
            case "command.succeeded": {
                String capability = str(p.get("capability"));
                String by = who != null ? who : "Someone";
                String detail = who != null ? room : NOT_KNOWN_WHO;
                if (capability == null)
                    return finish(e, List.of(actor(by), t(" changed "), d), detail, false);
                Change c = new Change(capability, scalar(p.get("value")));
                return finish(e, changed(c, by, d, ctx), detail, false);
            }
            case "command.failed":
                return finish(e, failure(p, d), (who != null ? who : "Someone") + " tried to " + attempt(p, ctx), true);
            case "connection.failure":
                return finish(
                        e,
                        e.deviceId != null ? List.of(d, t(" lost its connection"))
                                : List.of(t("The hub had a connection problem")),
                        room,
                        true);
            case "server.started":
                return finish(e, List.of(t("The hub started")), "", false);
            default:
                return finish(
                        e,
                        e.deviceId != null ? List.of(t("Something happened to "), d) : List.of(t("Something happened on the hub")),
                        room,
                        false);
        }
    }

    /** The values a device.state_changed event reports, without read-only readings when something settable changed. */
    public static List<Change> stateChanges(EventRecord e, Context ctx) {
        List<String> names = new ArrayList<>();
        if (e.payload != null && e.payload.get("changed") instanceof List<?> list)
            for (Object o : list) names.add(String.valueOf(o));
        Map<?, ?> values = e.payload != null && e.payload.get("values") instanceof Map<?, ?> m ? m : Map.of();
        List<Change> all = new ArrayList<>();
        for (String n : names) all.add(new Change(n, scalar(values.get(n))));
        List<Change> settable = new ArrayList<>();
        for (Change c : all) {
            Capability cap = capOf(c.capability, ctx);
            if (cap == null || !Boolean.FALSE.equals(cap.writable)) settable.add(c);
        }
        return settable.isEmpty() ? all : settable;
    }

    /** The single value an event set, or null when it is about something else. */
    public static Change changeOf(EventRecord e, Context ctx) {
        Map<String, Object> p = e.payload == null ? Map.of() : e.payload;
        if ("command.succeeded".equals(e.type)) {
            String capability = str(p.get("capability"));
            Object value = scalar(p.get("value"));
            return capability != null && value != null ? new Change(capability, value) : null;
        }
        if (!"device.state_changed".equals(e.type)) return null;
        List<Change> changes = stateChanges(e, ctx);
        return changes.size() == 1 && changes.get(0).value != null ? changes.get(0) : null;
    }

    /** The error code of a failed command, or null. */
    public static String errorCode(Map<String, Object> p) {
        return p.get("error") instanceof Map<?, ?> err ? str(err.get("code")) : null;
    }

    static boolean isLock(String capability) {
        return LOCK.matcher(capability).find();
    }

    /** Human words for a capability name: its label, or the name with spaces, capitalised. */
    static String humanize(String name) {
        String s = name.replace('_', ' ');
        return s.isEmpty() ? s : s.substring(0, 1).toUpperCase(Locale.ROOT) + s.substring(1);
    }

    static String valueText(Object value, String name, Context ctx) {
        if (value instanceof Boolean b) return b ? "on" : "off";
        if (value instanceof String s) return s.replace('_', ' ');
        Capability cap = capOf(name, ctx);
        String number = numberText((Number) value);
        if (cap != null && ("integer".equals(cap.type) || "number".equals(cap.type)) && cap.unit != null && !cap.unit.isEmpty())
            return number + " " + cap.unit;
        return number;
    }

    /** JavaScript's String(n) for a number: 70 not 70.0, 21.5 as it is. */
    static String numberText(Number n) {
        double d = n.doubleValue();
        if (d == Math.rint(d) && !Double.isInfinite(d) && Math.abs(d) < 1e15) return String.valueOf((long) d);
        return new BigDecimal(Double.toString(d)).stripTrailingZeros().toPlainString();
    }

    private static Capability capOf(String name, Context ctx) {
        for (Capability c : ctx.capabilities) if (name.equals(c.name)) return c;
        return null;
    }

    private static String labelOf(String name, Context ctx) {
        Capability cap = capOf(name, ctx);
        String label = cap != null && cap.label != null ? cap.label : humanize(name);
        return label.toLowerCase(Locale.ROOT);
    }

    private static String str(Object v) {
        return v instanceof String s && !s.isEmpty() ? s : null;
    }

    private static Object scalar(Object v) {
        return v instanceof String || v instanceof Number || v instanceof Boolean ? v : null;
    }

    private static Part actor(String name) {
        return new Part(name, true);
    }

    private static Part t(String text) {
        return new Part(text, false);
    }

    private static List<Part> did(String who, String verb, String passive, Part d) {
        return who != null ? List.of(actor(who), t(" " + verb + " "), d) : List.of(d, t(" " + passive));
    }

    private static Sentence finish(EventRecord e, List<Part> parts, String detail, boolean problem) {
        List<Part> out = new ArrayList<>(parts);
        Part first = out.get(0);
        if (!first.actor()) {
            String s = first.text();
            out.set(0, new Part(s.isEmpty() ? s : s.substring(0, 1).toUpperCase(Locale.ROOT) + s.substring(1), false));
        }
        StringBuilder text = new StringBuilder();
        for (Part part : out) text.append(part.text());
        List<String> categories = new ArrayList<>();
        if (e.deviceId != null) categories.add(DEVICE);
        if (problem) categories.add(PROBLEM);
        if (e.actor != null) categories.add(PEOPLE);
        return new Sentence(text.toString(), detail == null ? "" : detail, categories, problem);
    }

    /** "Priya turned on Desk lamp", or "Desk lamp turned on" when nobody is named. */
    private static List<Part> changed(Change c, String who, Part d, Context ctx) {
        String capability = c.capability;
        Object value = c.value;
        List<Part> by = who == null ? List.of() : List.of(actor(who));
        if (value instanceof Boolean b && (capability.equals("power") || isLock(capability))) {
            String verb = isLock(capability)
                    ? (b ? "locked" : "unlocked")
                    : (b ? "turned on" : "turned off");
            if (!by.isEmpty()) return List.of(by.get(0), t(" " + verb + " "), d);
            return List.of(d, t(" " + verb));
        }
        String label = labelOf(capability, ctx);
        String to = value == null ? null : valueText(value, capability, ctx);
        String tail = to == null ? "" : " to " + to;
        if (!by.isEmpty()) return List.of(by.get(0), t(" changed "), d, t(" " + label + tail));
        return List.of(d, t(" " + label + " changed" + tail));
    }

    /** What the person was trying to do, for the line under a failure. */
    private static String attempt(Map<String, Object> p, Context ctx) {
        String capability = str(p.get("capability"));
        if (capability == null) return "change it";
        Object value = scalar(p.get("value"));
        if (isLock(capability)) {
            if (value == null) return "lock or unlock it";
            boolean unlock = Boolean.FALSE.equals(value) || "unlocked".equals(value) || "unlock".equals(value);
            return unlock ? "unlock it" : "lock it";
        }
        if (capability.equals("power")) {
            if (!(value instanceof Boolean b)) return "turn it on or off";
            return b ? "turn it on" : "turn it off";
        }
        String label = labelOf(capability, ctx);
        return value == null ? "change its " + label : "set its " + label + " to " + valueText(value, capability, ctx);
    }

    private static List<Part> failure(Map<String, Object> p, Part d) {
        String code = errorCode(p);
        if (code == null && "timed_out".equals(p.get("status"))) code = "TIMEOUT";
        if (code == null) return List.of(t("Something went wrong with "), d);
        return switch (code) {
            case "ADAPTER_TIMEOUT", "TIMEOUT" -> List.of(d, t(" didn\u2019t respond"));
            case "DEVICE_OFFLINE" -> List.of(d, t(" was offline"));
            case "ADAPTER_UNAVAILABLE" -> List.of(d, t(" couldn\u2019t be reached"));
            case "ADAPTER_ERROR" -> List.of(d, t(" reported a problem"));
            case "CAPABILITY_UNSUPPORTED" -> List.of(d, t(" can\u2019t do that"));
            case "CAPABILITY_READ_ONLY" -> List.of(d, t(" can\u2019t be changed that way"));
            case "VALUE_OUT_OF_RANGE" -> List.of(d, t(" can\u2019t be set that high or low"));
            case "VALIDATION_FAILED" -> List.of(d, t(" didn\u2019t understand the request"));
            case "FORBIDDEN" -> List.of(t("Changing "), d, t(" wasn\u2019t allowed"));
            case "NOT_FOUND" -> List.of(d, t(" couldn\u2019t be found"));
            case "CONFLICT" -> List.of(d, t(" was busy with another request"));
            case "RATE_LIMITED" -> List.of(t("Too many requests for "), d);
            case "INTERNAL" -> List.of(t("The hub had a problem with "), d);
            default -> List.of(t("Something went wrong with "), d);
        };
    }

    private static Sentence moved(EventRecord e, Map<String, Object> p, String who, Part d, Context ctx) {
        String fromId = str(p.get("fromGroupId"));
        String toId = str(p.get("toGroupId"));
        String from = fromId == null ? null : ctx.rooms.get(fromId);
        String to = toId == null ? null : ctx.rooms.getOrDefault(toId, "another room");
        if (to == null) {
            String room = from != null ? from : "its room";
            List<Part> parts = who != null
                    ? List.of(actor(who), t(" took "), d, t(" out of " + room))
                    : List.of(d, t(" left " + room));
            return finish(e, parts, "", false);
        }
        List<Part> parts = who != null
                ? List.of(actor(who), t(" moved "), d, t(" to " + to))
                : List.of(d, t(" moved to " + to));
        return finish(e, parts, from != null ? "It was in " + from : "", false);
    }

    private static Sentence stateChanged(EventRecord e, Map<String, Object> p, String who, Part d, String room, Context ctx) {
        List<Change> changes = stateChanges(e, ctx);
        String hidden = who != null || ctx.alone ? room : CHANGED_AT_DEVICE;
        if (changes.size() == 1) return finish(e, changed(changes.get(0), who, d, ctx), hidden, false);
        StringBuilder list = new StringBuilder();
        for (Change c : changes) {
            if (list.length() > 0) list.append(", ");
            list.append(labelOf(c.capability, ctx));
            if (c.value != null) list.append(' ').append(valueText(c.value, c.capability, ctx));
        }
        List<Part> parts = who != null ? List.of(actor(who), t(" changed "), d) : List.of(d, t(" changed"));
        String detail = list.length() > 0 ? humanize(list.toString()) : hidden;
        return finish(e, parts, detail, false);
    }

    private static Sentence status(EventRecord e, Map<String, Object> p, Part d, String room) {
        String status = str(p.get("status"));
        if ("offline".equals(status)) return finish(e, List.of(d, t(" went offline")), room, true);
        if ("online".equals(status)) return finish(e, List.of(d, t(" came online")), room, false);
        return finish(e, List.of(d, t(" may be offline")), room, false);
    }
}
