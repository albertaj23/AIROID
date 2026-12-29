package com.nexus.core.dto;

/** POST /groups/:id/commands (contract 1.3.0, ADR-0011): one {@code set} for every member that can write {@code capability}. */
public class GroupCommandRequest {
    public String capability;
    /** Boolean, Number or String. */
    public Object value;
    /** Optional retry key; applies per device. One fresh key per user action. */
    public String idempotencyKey;
}
