package com.nexus.core.dto;

/** POST /auth/reset. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class CompletePasswordResetRequest {
    public String token;
    public String password;
}
