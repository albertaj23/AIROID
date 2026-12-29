package com.nexus.core.dto;

/** POST /auth/sessions/revoke-others response. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class RevokeOthersResponse {
    public Integer revoked;
}
