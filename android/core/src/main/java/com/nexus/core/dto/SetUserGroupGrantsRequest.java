package com.nexus.core.dto;

import java.util.List;

/** PUT /user-groups/:id/grants. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class SetUserGroupGrantsRequest {
    public List<String> deviceGroupIds;
}
