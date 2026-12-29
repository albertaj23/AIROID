package com.nexus.core.dto;

/** POST /hub/networks/:id/admins. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class AddNetworkAdminRequest {
    public String userId;
}
