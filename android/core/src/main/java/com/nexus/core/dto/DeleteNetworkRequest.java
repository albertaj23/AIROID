package com.nexus.core.dto;

/** DELETE /networks/:id: the name, repeated. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class DeleteNetworkRequest {
    public String name;
}
