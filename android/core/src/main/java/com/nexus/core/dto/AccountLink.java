package com.nexus.core.dto;

/** A pending join or reset link (ADR-0014). Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class AccountLink {
    public String expiresAt;
    /** queued | sent | failed | manual */
    public String delivery;
    public String link;
}
