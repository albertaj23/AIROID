package com.nexus.android.ui.groups;

import com.nexus.android.ui.UiText;
import com.nexus.core.present.MembershipMove;
import java.util.List;

/** How a drag-and-drop move (or its Undo) ended, with the names as they were when it started. */
public final class MoveResult {
    public enum Kind { MOVED, UNDONE, FAILED }

    public final Kind kind;
    /** What actually changed (empty when the move failed); what Undo reverses. */
    public final List<MembershipMove> moves;
    public final int count;
    /** The device's name when exactly one device was moved, else null. */
    public final String device;
    /** The target group's name, or null for Ungrouped. */
    public final String toName;
    /** The group the first device came from, or null for Ungrouped. */
    public final String fromName;
    /** Why it failed, or null. */
    public final UiText error;

    /** Until when Undo is offered (elapsed realtime; 0 = not shown yet), so a rotation re-offers only the rest. */
    long undoDeadline;
    /** The offer was used or swiped away. */
    boolean undoClosed;

    MoveResult(Kind kind, List<MembershipMove> moves, int count, String device, String toName, String fromName, UiText error) {
        this.kind = kind;
        this.moves = moves;
        this.count = count;
        this.device = device;
        this.toName = toName;
        this.fromName = fromName;
        this.error = error;
    }
}
