package com.nexus.core.dto;

/** Who a join or reset link is for. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class AccountTokenInfo {
    public String name;
    public String email;
    public String expiresAt;
}
