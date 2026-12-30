package com.nexus.core.dto;

/** POST /auth/email. The address counts once verified. */
public class SetEmailRequest {
    public String email;
    public String currentPassword;
}
