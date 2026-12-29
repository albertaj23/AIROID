package com.nexus.core.dto;

/** GET /auth/sessions response. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class SessionList {
    public java.util.List<SessionSummary> items;
}
