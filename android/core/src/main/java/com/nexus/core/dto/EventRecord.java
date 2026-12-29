package com.nexus.core.dto;

import java.util.Map;

/** Persisted event. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class EventRecord {
    public String id;
    public String type;
    public String deviceId;
    public Map<String, Object> payload;
    public String timestamp;
}
