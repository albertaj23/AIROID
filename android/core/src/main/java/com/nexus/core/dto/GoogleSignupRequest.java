package com.nexus.core.dto;

/** POST /auth/google/signup. The password is optional. */
public class GoogleSignupRequest {
    public String ticket;
    public String username;
    public String password;
    public String clientType;
}
