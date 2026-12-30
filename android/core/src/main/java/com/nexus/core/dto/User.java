package com.nexus.core.dto;

/** A user. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class User {
    public String id;
    public String username;
    public String role;
    /** invited | active | disabled */
    public String status;
    public String email;
    /** An address waiting for its confirmation link (2.4.0). */
    public String pendingEmail;
    public AccountLink invitation;
    public String createdAt;
}
