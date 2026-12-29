package com.nexus.core.dto;

/** The token from a join or reset link. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class AccountTokenRequest {
    public String token;
}
