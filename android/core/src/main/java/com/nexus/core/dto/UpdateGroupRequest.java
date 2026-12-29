package com.nexus.core.dto;

/** PATCH /groups/:id. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class UpdateGroupRequest {
    public String name;
    public String description;
}
