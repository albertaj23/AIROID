package com.nexus.core.dto;

/** DELETE /auth/me: the password, or a fresh Google ID token for an account without one. */
public class DeleteAccountRequest {
    public String currentPassword;
    public String idToken;
}
