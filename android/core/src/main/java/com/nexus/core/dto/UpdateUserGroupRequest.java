package com.nexus.core.dto;

/** PATCH /user-groups/:id. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class UpdateUserGroupRequest {
    public String name;
    public String description;
}
