package com.nexus.core.dto;

/** One membership of the signed-in account. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class NetworkMembership {
    public String id;
    public String name;
    /** admin | member */
    public String role;
    /** active | pending */
    public String status;
}
