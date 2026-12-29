package com.nexus.core.dto;

/** POST /users/:id/password (admin). Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class ResetPasswordRequest {
    public String newPassword;
}
