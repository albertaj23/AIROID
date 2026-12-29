package com.nexus.android.ui.groups;

import com.nexus.core.dto.Group;
import com.nexus.core.present.GroupActions;
import com.nexus.core.present.GroupRun;
import java.util.List;

/** One group on the Groups screen: its actions, whether a group command is being sent, and the latest run's results. */
public final class GroupRow {
    public final Group group;
    public final GroupActions actions;
    /** The latest group action of this group (immutable copy), or null. */
    public final GroupRun run;
    /** A group command is being submitted. */
    public final boolean sending;

    /** Member chips, sorted by name. */
    public final List<Member> members;
    /** The group is still being created: it has no actions and takes no drops yet. */
    public final boolean creating;

    public GroupRow(Group group, GroupActions actions, GroupRun run, boolean sending, List<Member> members, boolean creating) {
        this.members = members;
        this.creating = creating;
        this.group = group;
        this.actions = actions;
        this.run = run;
        this.sending = sending;
    }
}
