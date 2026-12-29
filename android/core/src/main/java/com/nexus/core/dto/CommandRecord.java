package com.nexus.core.dto;

/** A command and its outcome. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class CommandRecord {
    public String id;
    public String deviceId;
    public CommandRequest request;
    /** Present when the submission carried one (CCR-REV-001). */
    public String idempotencyKey;
    /** pending | succeeded | failed | timed_out | rejected */
    public String status;
    public ErrorBody error;
    public Long resultVersion;
    public String createdAt;
    public String completedAt;
}
