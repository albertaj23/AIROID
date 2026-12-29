package com.nexus.core.present;

import com.nexus.core.dto.CreateDeviceRequest;
import com.nexus.core.dto.SimulatorProfile;
import com.nexus.core.dto.UpdateDeviceRequest;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Builds request bodies from form input. Profiles come from the server (ADR-0007 §6): capability
 * sets are never hard-coded. Validation stays on the server; these only shape the JSON.
 */
public final class DeviceForms {
    private DeviceForms() {}

    /** {@code POST /devices} for a simulated device of the given profile. */
    public static CreateDeviceRequest fromProfile(SimulatorProfile p, String name) {
        CreateDeviceRequest r = new CreateDeviceRequest();
        r.name = name == null || name.trim().isEmpty() ? p.defaultName : name.trim();
        r.type = p.type;
        r.connection = "simulator";
        r.capabilities = p.capabilities == null ? new ArrayList<>() : new ArrayList<>(p.capabilities);
        Map<String, Object> config = new LinkedHashMap<>();
        config.put("profile", p.profile);
        if (p.defaultConfig != null) config.putAll(p.defaultConfig);
        r.adapterConfig = config;
        if (p.defaultState != null && !p.defaultState.isEmpty()) r.initialState = new LinkedHashMap<>(p.defaultState);
        return r;
    }

    /**
     * {@code PATCH /devices/:id} with only the fields that changed (the contract rejects an empty
     * body; returns null when nothing changed).
     */
    public static UpdateDeviceRequest update(
            String oldName, String oldType, Map<String, Object> oldMetadata,
            String name, String type, Map<String, Object> metadata) {
        return update(oldName, oldType, oldMetadata, null, name, type, metadata, null);
    }

    /**
     * As above, plus the single group choice (ADR-0011). {@code groupIds} is sent only when
     * {@code choice} (null = untouched) differs from {@code oldGroupId} (the device's current group
     * or null); a choice of "No group" sends an empty list.
     */
    public static UpdateDeviceRequest update(
            String oldName, String oldType, Map<String, Object> oldMetadata, String oldGroupId,
            String name, String type, Map<String, Object> metadata, GroupChoice choice) {
        UpdateDeviceRequest r = new UpdateDeviceRequest();
        boolean any = false;
        if (name != null && !name.trim().equals(oldName)) {
            r.name = name.trim();
            any = true;
        }
        if (type != null && !type.equals(oldType)) {
            r.type = type;
            any = true;
        }
        Map<String, Object> old = oldMetadata == null ? Map.of() : oldMetadata;
        if (metadata != null && !metadata.equals(old)) {
            r.metadata = metadata;
            any = true;
        }
        if (choice != null && !java.util.Objects.equals(choice.groupId, oldGroupId)) {
            r.groupIds = choice.groupId == null ? new ArrayList<>() : new ArrayList<>(List.of(choice.groupId));
            any = true;
        }
        return any ? r : null;
    }

    /** The picked group of the single-choice picker; {@code groupId} null is "No group". */
    public static final class GroupChoice {
        public final String groupId;

        public GroupChoice(String groupId) {
            this.groupId = groupId;
        }
    }

    /**
     * Parses metadata typed one {@code key=value} per line. {@code true}/{@code false} become
     * booleans and numbers become numbers; everything else stays a string. Blank lines are skipped.
     *
     * @throws IllegalArgumentException naming the first line without a key
     */
    public static Map<String, Object> parseMetadata(String text) {
        Map<String, Object> out = new LinkedHashMap<>();
        if (text == null) return out;
        String[] lines = text.split("\\r?\\n");
        for (int i = 0; i < lines.length; i++) {
            String line = lines[i].trim();
            if (line.isEmpty()) continue;
            int eq = line.indexOf('=');
            String key = eq < 0 ? line : line.substring(0, eq).trim();
            if (eq <= 0 || key.isEmpty()) throw new IllegalArgumentException("Line " + (i + 1) + ": use key=value");
            out.put(key, scalar(line.substring(eq + 1).trim()));
        }
        return out;
    }

    /** The inverse of {@link #parseMetadata}. */
    public static String formatMetadata(Map<String, Object> metadata) {
        if (metadata == null || metadata.isEmpty()) return "";
        List<String> lines = new ArrayList<>();
        for (Map.Entry<String, Object> e : metadata.entrySet()) {
            lines.add(e.getKey() + "=" + ControlSpec.format(e.getValue(), null));
        }
        return String.join("\n", lines);
    }

    static Object scalar(String v) {
        if (v.equals("true")) return Boolean.TRUE;
        if (v.equals("false")) return Boolean.FALSE;
        if (v.matches("-?\\d{1,18}")) return Long.parseLong(v);
        if (v.matches("-?\\d+\\.\\d+([eE][-+]?\\d+)?")) return Double.parseDouble(v);
        return v;
    }
}
