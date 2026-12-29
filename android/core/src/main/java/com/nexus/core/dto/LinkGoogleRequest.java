package com.nexus.core.dto;

/** POST /auth/google/link. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class LinkGoogleRequest {
    public String idToken;
    /** Required when the account has a password (contract 2.1.0, threat model R-1). */
    public String currentPassword;
}
