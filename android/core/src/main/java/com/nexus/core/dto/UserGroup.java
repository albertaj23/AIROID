package com.nexus.core.dto;

import java.util.List;

/** A user group and the device groups it may use (ADR-0015). Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class UserGroup {
    public String id;
    public String name;
    public String description;
    public List<String> userIds;
    public List<String> deviceGroupIds;
    public String networkId;
}
