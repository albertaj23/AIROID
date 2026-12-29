package com.nexus.core.dto;

/** POST /auth/login. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class LoginRequest {
    public String username;
    public String password;
    /** web | android */
    public String clientType;

    public static LoginRequest android(String username, String password) {
        LoginRequest r = new LoginRequest();
        r.username = username;
        r.password = password;
        r.clientType = "android";
        return r;
    }
}
