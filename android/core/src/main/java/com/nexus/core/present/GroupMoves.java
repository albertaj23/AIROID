package com.nexus.core.present;

import com.nexus.core.dto.Group;
import java.util.Collection;

/** Groups are exclusive (ADR-0011): which group a device is in now, for the "Move X from A to B?" prompt. */
public final class GroupMoves {
    private GroupMoves() {}

    /** The group {@code deviceId} belongs to, or null when ungrouped. */
    public static Group groupOf(String deviceId, Collection<Group> groups) {
        if (deviceId == null || groups == null) return null;
        for (Group g : groups) if (g != null && g.deviceIds != null && g.deviceIds.contains(deviceId)) return g;
        return null;
    }

    /**
     * The group the device would leave when joining {@code targetGroupId}, or null when no
     * confirmation is needed (ungrouped, already in the target, or no target = "No group").
     */
    public static Group movingFrom(String deviceId, String targetGroupId, Collection<Group> groups) {
        if (targetGroupId == null) return null;
        Group current = groupOf(deviceId, groups);
        return current == null || targetGroupId.equals(current.id) ? null : current;
    }
}
