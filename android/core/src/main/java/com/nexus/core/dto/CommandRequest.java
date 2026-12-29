package com.nexus.core.dto;

/** Command body: set {capability, value} or toggle {capability}. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class CommandRequest {
    /** set | toggle */
    public String type;
    public String capability;
    /** Boolean, Number or String; null for toggle. */
    public Object value;
    /**
     * Optional retry key (CCR-REV-001, contract 1.1.0): one fresh key per user action, reused only
     * for automatic retries of that same attempt. Null = no deduplication.
     */
    public String idempotencyKey;

    /** A copy carrying {@code key}; the original is left unchanged. */
    public CommandRequest withIdempotencyKey(String key) {
        CommandRequest c = new CommandRequest();
        c.type = type;
        c.capability = capability;
        c.value = value;
        c.idempotencyKey = key;
        return c;
    }

    public static CommandRequest set(String capability, Object value) {
        CommandRequest c = new CommandRequest();
        c.type = "set";
        c.capability = capability;
        c.value = value;
        return c;
    }

    public static CommandRequest toggle(String capability) {
        CommandRequest c = new CommandRequest();
        c.type = "toggle";
        c.capability = capability;
        return c;
    }
}
