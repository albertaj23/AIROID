package com.nexus.core.present;

/** One device whose group changed (ADR-0012); a null group id means "ungrouped". Used to offer Undo. */
public final class MembershipMove {
    public final String deviceId;
    public final String fromGroupId;
    public final String toGroupId;

    public MembershipMove(String deviceId, String fromGroupId, String toGroupId) {
        this.deviceId = deviceId;
        this.fromGroupId = fromGroupId;
        this.toGroupId = toGroupId;
    }
}
