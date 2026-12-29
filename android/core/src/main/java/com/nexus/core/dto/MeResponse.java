package com.nexus.core.dto;

/** GET /auth/me. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class MeResponse {
    public User user;
    public SessionInfo session;
    public GoogleAccountStatus google;
    public Access access;
}
