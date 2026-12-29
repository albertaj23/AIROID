package com.nexus.core.dto;

import java.util.List;

/** POST /groups. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class CreateGroupRequest {
    public String name;
    public String description;
    public List<String> deviceIds;
    public String networkId;
}
