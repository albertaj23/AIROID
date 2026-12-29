package com.nexus.core.dto;

/** Change a role, or approve (status active). Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class UpdateNetworkMemberRequest {
    public String role;
    public String status;
}
