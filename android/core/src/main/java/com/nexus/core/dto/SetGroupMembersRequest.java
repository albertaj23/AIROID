package com.nexus.core.dto;

import java.util.List;

/** PUT /groups/:id/members. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class SetGroupMembersRequest {
    public List<String> deviceIds;
}
