package com.nexus.core.dto;

import java.util.List;

/** POST /user-groups. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class CreateUserGroupRequest {
    public String name;
    public String description;
    public List<String> userIds;
    public List<String> deviceGroupIds;
    public String networkId;
}
