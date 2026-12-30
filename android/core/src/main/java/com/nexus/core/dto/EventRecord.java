package com.nexus.core.dto;

import java.util.Map;

/** Persisted event. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class EventRecord {
    public String id;
    public String type;
    public String deviceId;
    /** Who did it, when a person did and the hub recorded it (contract 2.4.0). */
    public Actor actor;
    public Map<String, Object> payload;
    public String timestamp;
}
