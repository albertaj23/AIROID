package com.nexus.core.dto;

import java.util.List;

/** POST /groups/:id/members (contract 1.4.0, ADR-0012): adds these devices, moving them if needed. */
public class AddGroupMembersRequest {
    public List<String> deviceIds;
}
