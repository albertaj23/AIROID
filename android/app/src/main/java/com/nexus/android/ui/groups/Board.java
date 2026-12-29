package com.nexus.android.ui.groups;

import java.util.List;

/** What the Groups screen shows: the group sections and the devices in none. */
public final class Board {
    public final List<GroupRow> groups;
    public final List<Member> ungrouped;
    /** With no devices at all there is nothing to drag, so the drop zones are hidden. */
    public final boolean hasDevices;

    Board(List<GroupRow> groups, List<Member> ungrouped, boolean hasDevices) {
        this.groups = groups;
        this.ungrouped = ungrouped;
        this.hasDevices = hasDevices;
    }
}
