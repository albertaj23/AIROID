package com.nexus.core.dto;

import java.util.Map;

/** Device state (ADR-0004): reported, desired, version. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class DeviceState {
    public String deviceId;
    public long version;
    public Map<String, Object> reported;
    public Map<String, Object> desired;
    public String updatedAt;
}
