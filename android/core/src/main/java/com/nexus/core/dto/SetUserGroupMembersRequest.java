package com.nexus.core.dto;

import java.util.List;

/** PUT /user-groups/:id/members. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class SetUserGroupMembersRequest {
    public List<String> userIds;
}
