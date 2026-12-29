package com.nexus.core.dto;

/** A member as a network's admins see them. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class NetworkMember {
    public String userId;
    public String username;
    public String role;
    public String status;
    public String joinedAt;
}
