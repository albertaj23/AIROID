package com.nexus.core.dto;

import java.util.List;
import java.util.Map;

/** POST /devices. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class CreateDeviceRequest {
    public String name;
    public String type;
    public String connection;
    public List<Capability> capabilities;
    public Map<String, Object> metadata;
    public Map<String, Object> adapterConfig;
    public List<String> groupIds;
    public Map<String, Object> initialState;
    public String networkId;
}
