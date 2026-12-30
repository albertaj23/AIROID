package com.nexus.core.dto;

/** A network with the caller's own membership. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class MyNetwork extends Network {
    public String role;
    public String status;
    /** Whether the caller may see this network's activity (contract 2.4.0). Absent: they may. */
    public Boolean canSeeActivity;
}
