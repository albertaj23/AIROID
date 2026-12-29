package com.nexus.core.dto;

/** POST /auth/google/token. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class GoogleTokenRequest {
    public String idToken;
    public String clientType;
}
