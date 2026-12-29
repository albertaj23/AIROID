package com.nexus.core.dto;

import java.util.List;
import java.util.Map;

/** A built-in simulator profile. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class SimulatorProfile {
    public String profile;
    public String type;
    public String defaultName;
    public List<Capability> capabilities;
    public Map<String, Object> defaultState;
    public Map<String, Object> defaultConfig;
}
