package com.nexus.core.dto;

/** A network's join code as its admins see it afterwards: never the code. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class JoinCode {
    public String createdAt;
    public String expiresAt;
    public Integer maxUses;
    public Integer usesLeft;
}
