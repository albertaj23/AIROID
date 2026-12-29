package com.nexus.core.dto;

/** PATCH /networks/:id. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class UpdateNetworkRequest {
    public String name;
    public Boolean approveJoins;
}
