package com.nexus.core.dto;

import java.util.List;

/** Device group. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class Group {
    public String id;
    public String name;
    public String description;
    public List<String> deviceIds;
    public String networkId;
    public String createdAt;
    public String updatedAt;
}
