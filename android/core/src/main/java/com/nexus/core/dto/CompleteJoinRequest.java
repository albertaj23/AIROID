package com.nexus.core.dto;

/** POST /auth/join: a password or a Google identity, not both. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class CompleteJoinRequest {
    public String token;
    public String password;
    public Google google;
    public String clientType;

    public static class Google {
        public String idToken;
    }
}
