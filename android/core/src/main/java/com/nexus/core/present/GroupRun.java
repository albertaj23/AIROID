package com.nexus.core.present;

import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.GroupCommandItem;
import com.nexus.core.dto.GroupCommandResponse;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.function.Function;

/**
 * The state of one group action (ADR-0011, design §18.3): one row per member, each following its
 * own command to a final status. The group is "done" only when every submitted member has a final
 * result. Mutable; confine to one thread (the ViewModel publishes immutable copies via {@link #snapshot()}).
 */
public final class GroupRun {
    public enum State { PENDING, DONE, FAILED, SKIPPED }

    /** One member's row. */
    public static final class Member {
        public final String deviceId;
        public final String name;
        public final String commandId;
        public final State state;
        /** The server's error message for a failure, a status word, or the skip reason code. */
        public final String detail;

        Member(String deviceId, String name, String commandId, State state, String detail) {
            this.deviceId = deviceId;
            this.name = name;
            this.commandId = commandId;
            this.state = state;
            this.detail = detail;
        }
    }

    private final String groupId;
    private final String capability;
    private final List<Member> members = new ArrayList<>();

    private GroupRun(String groupId, String capability) {
        this.groupId = groupId;
        this.capability = capability;
    }

    /** Builds the run from the 202 response; {@code nameOf} gives a device's display name (null = unknown). */
    public static GroupRun start(GroupCommandResponse response, String capability, Function<String, String> nameOf) {
        GroupRun run = new GroupRun(response == null ? null : response.groupId, capability);
        if (response == null || response.items == null) return run;
        for (GroupCommandItem item : response.items) {
            String name = nameOf.apply(item.deviceId);
            if (name == null) name = item.deviceId;
            if (!item.isSubmitted()) {
                run.members.add(new Member(item.deviceId, name, null, State.SKIPPED, item.reason));
            } else {
                run.members.add(fromRecord(item.deviceId, name, item.command));
            }
        }
        return run;
    }

    private static Member fromRecord(String deviceId, String name, CommandRecord c) {
        String id = c == null ? null : c.id;
        String status = c == null ? null : c.status;
        if ("succeeded".equals(status)) return new Member(deviceId, name, id, State.DONE, null);
        if (status == null || "pending".equals(status)) return new Member(deviceId, name, id, State.PENDING, null);
        String detail = c.error != null && c.error.message != null && !c.error.message.isBlank() ? c.error.message : status;
        return new Member(deviceId, name, id, State.FAILED, detail); // failed | timed_out | rejected | newer statuses
    }

    public String groupId() {
        return groupId;
    }

    public String capability() {
        return capability;
    }

    public List<Member> members() {
        return Collections.unmodifiableList(members);
    }

    /** Applies a {@code command:result} (or a polled record); true when a row changed. */
    public boolean apply(CommandRecord record) {
        if (record == null || record.id == null) return false;
        for (int i = 0; i < members.size(); i++) {
            Member m = members.get(i);
            if (record.id.equals(m.commandId) && m.state == State.PENDING) {
                Member next = fromRecord(m.deviceId, m.name, record);
                if (next.state == State.PENDING) return false;
                members.set(i, next);
                return true;
            }
        }
        return false;
    }

    public List<String> pendingCommandIds() {
        List<String> ids = new ArrayList<>();
        for (Member m : members) if (m.state == State.PENDING && m.commandId != null) ids.add(m.commandId);
        return ids;
    }

    public int submitted() {
        return members.size() - count(State.SKIPPED);
    }

    public int count(State s) {
        int n = 0;
        for (Member m : members) if (m.state == s) n++;
        return n;
    }

    /** True once every submitted member has a final result (a group with nothing submitted is finished). */
    public boolean isFinished() {
        return count(State.PENDING) == 0;
    }

    /** The failed rows as "Porch light: device offline". */
    public List<String> failures() {
        List<String> out = new ArrayList<>();
        for (Member m : members) if (m.state == State.FAILED) out.add(m.name + ": " + m.detail);
        return out;
    }

    /** "4 of 5 done · 1 failed (Porch light: device offline)", plus "· 2 waiting" / "· 1 skipped" parts. */
    public String summary() {
        StringBuilder sb = new StringBuilder();
        sb.append(count(State.DONE)).append(" of ").append(submitted()).append(" done");
        int failed = count(State.FAILED);
        if (failed > 0) sb.append(" · ").append(failed).append(" failed (").append(String.join(", ", failures())).append(')');
        int pending = count(State.PENDING);
        if (pending > 0) sb.append(" · ").append(pending).append(" waiting");
        int skipped = count(State.SKIPPED);
        if (skipped > 0) sb.append(" · ").append(skipped).append(" skipped");
        return sb.toString();
    }

    /** An independent copy for publishing to the UI. */
    public GroupRun snapshot() {
        GroupRun copy = new GroupRun(groupId, capability);
        copy.members.addAll(members); // Member is immutable
        return copy;
    }
}
