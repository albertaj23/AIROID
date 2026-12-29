package com.nexus.core.dto;

import java.util.List;
import java.util.Map;

/** A discovered device awaiting approval. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class DiscoveryCandidate {
    public String id;
    public String source;
    public String name;
    public String type;
    public String connection;
    public List<Capability> capabilities;
    public Map<String, Object> adapterConfig;
    public String discoveredAt;
    /** pending | approved | rejected */
    public String status;
}
