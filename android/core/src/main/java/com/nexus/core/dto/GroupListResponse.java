package com.nexus.core.dto;

import java.util.List;

/** GET /groups. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class GroupListResponse {
    public List<Group> items;
}
