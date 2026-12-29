package com.nexus.core.dto;

import java.util.List;

/** Answer of POST /groups/:id/members and DELETE /groups/:id/members/:deviceId. */
public class GroupMembershipChange {
    public Group group;
    /** Only the devices whose group changed, sorted by device id. */
    public List<MovedDevice> moved;
}
