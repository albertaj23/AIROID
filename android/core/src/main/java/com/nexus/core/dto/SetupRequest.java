package com.nexus.core.dto;

/** POST /auth/setup: first admin account (ADR-0008). Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class SetupRequest {
    public String username;
    public String password;
    public String clientType;
    /** required unless the request comes from the hub's own Mac; null = omitted */
    public String setupCode;
}
