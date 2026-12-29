package com.nexus.core.dto;

/** One member's outcome of a group command. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class GroupCommandItem {
    public static final String SUBMITTED = "submitted";
    public static final String SKIPPED = "skipped";

    public String deviceId;
    /** submitted | skipped (an unknown value from a newer hub counts as skipped). */
    public String outcome;
    /** Why a member was skipped: no_capability | read_only. */
    public String reason;
    /** The member's command as accepted (pending, or rejected with its error). */
    public CommandRecord command;

    public boolean isSubmitted() {
        return SUBMITTED.equals(outcome);
    }
}
