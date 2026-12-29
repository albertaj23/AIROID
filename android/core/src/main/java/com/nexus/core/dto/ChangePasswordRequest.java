package com.nexus.core.dto;

/** POST /auth/password. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class ChangePasswordRequest {
    public String currentPassword;
    public String newPassword;
}
