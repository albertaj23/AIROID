package com.nexus.core.dto;

import java.util.List;
import java.util.Map;

/** PATCH /devices/:id. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class UpdateDeviceRequest {
    public String name;
    public String type;
    public Map<String, Object> metadata;
    public List<String> groupIds;
}
