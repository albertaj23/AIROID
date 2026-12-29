package com.nexus.android.ui.groups;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** The local state of a member-chip drag: the devices being moved. */
public final class DragPayload {
    public final List<String> deviceIds;

    public DragPayload(List<String> deviceIds) {
        this.deviceIds = Collections.unmodifiableList(new ArrayList<>(deviceIds));
    }
}
