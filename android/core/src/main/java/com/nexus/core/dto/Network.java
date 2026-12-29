package com.nexus.core.dto;

/** A network (contract 2.2.0). Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class Network {
    public String id;
    public String name;
    public Boolean approveJoins;
    public String createdAt;
    public String updatedAt;
}
