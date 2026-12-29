package com.nexus.core.dto;

/** PATCH /users/:id (admin). Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class UpdateUserRequest {
    /** admin | member */
    public String role;
    public String email;
}
