package com.nexus.core.dto;

import com.google.gson.JsonObject;
import java.util.List;
import java.util.Set;

/**
 * A device capability (all variants: boolean, integer, number, enum, string; see `type`). Mirrors contracts schema; optional fields are null and omitted from JSON.
 *
 * <p>Forward compatibility (ADR-0007, AND-003): the parser ({@code Json}) maps a capability whose
 * {@code type} this client does not know, or whose fields it cannot read, to {@code type =
 * }{@link #UNSUPPORTED}, keeping {@code name}, {@code label} and {@code writable}. The device list
 * still loads and the UI shows that one control as unsupported. The original JSON is kept and
 * written back unchanged.
 */
public class Capability {
    /** Client-side type for a capability this client cannot render or command. */
    public static final String UNSUPPORTED = "unsupported";
    /** The capability types of this contract version. */
    public static final Set<String> KNOWN_TYPES = Set.of("boolean", "integer", "number", "enum", "string");

    public String name;
    public String label;
    /** boolean | integer | number | enum | string, or {@link #UNSUPPORTED} (client-side only) */
    public String type;
    public Boolean writable;
    public Double min;
    public Double max;
    public Double step;
    public String unit;
    /** enum only */
    public List<String> values;
    /** string only */
    public Integer maxLength;

    /** For an unsupported capability: the type the hub sent (may be null). Not serialized. */
    public transient String originalType;
    /** For an unsupported capability: the JSON as received, written back verbatim. Not serialized. */
    public transient JsonObject raw;

    public boolean isSupported() {
        return type != null && KNOWN_TYPES.contains(type);
    }
}
