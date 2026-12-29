package com.nexus.core.dto;

/** Session summary. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class SessionInfo {
    public String id;
    public String clientType;
    public String expiresAt;
}
