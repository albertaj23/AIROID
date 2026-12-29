package com.nexus.core.dto;

/** A user. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class User {
    public String id;
    public String username;
    public String role;
    /** invited | active | disabled */
    public String status;
    public String email;
    public AccountLink invitation;
    public String createdAt;
}
