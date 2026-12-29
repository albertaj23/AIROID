package com.nexus.core.dto;

/** One of your sessions (GET /auth/sessions, ADR-0008). Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class SessionSummary {
    public String id;
    /** web | android */
    public String clientType;
    public String createdAt;
    public String lastSeenAt;
    public String expiresAt;
    /** true for the session making the request */
    public Boolean current;
}
