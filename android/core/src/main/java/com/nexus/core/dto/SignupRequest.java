package com.nexus.core.dto;

/** POST /auth/signup. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class SignupRequest {
    public String username;
    public String password;
    public String clientType;
    public String email;
}
