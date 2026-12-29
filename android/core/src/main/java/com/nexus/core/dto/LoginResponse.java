package com.nexus.core.dto;

/** Login result; `token` is present for android clients. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class LoginResponse {
    public User user;
    public SessionInfo session;
    public String token;
}
