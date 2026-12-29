package com.nexus.core.dto;

/** POST /users (admin). Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class CreateUserRequest {
    public String username;
    public String email;
    /** Null sends an invitation instead. */
    public String password;
    /** admin | member */
    public String role;
    public String networkId;
}
