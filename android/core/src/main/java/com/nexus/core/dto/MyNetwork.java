package com.nexus.core.dto;

/** A network with the caller's own membership. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class MyNetwork extends Network {
    public String role;
    public String status;
}
