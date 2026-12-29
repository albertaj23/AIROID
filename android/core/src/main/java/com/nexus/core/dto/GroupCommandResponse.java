package com.nexus.core.dto;

import java.util.List;

/** Response of POST /groups/:id/commands (202). Mirrors contracts schema. */
public class GroupCommandResponse {
    public String groupId;
    public List<GroupCommandItem> items;
}
