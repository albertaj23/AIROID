package com.nexus.core.dto;

/** An account change (admin only). Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class AccountEvent {
    public String id;
    public String type;
    public String userId;
    public String username;
    public String actorId;
    public String timestamp;
}
