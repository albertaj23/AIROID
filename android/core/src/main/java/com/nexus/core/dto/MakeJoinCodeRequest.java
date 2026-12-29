package com.nexus.core.dto;

/** Both left out: 10 uses, 7 days. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class MakeJoinCodeRequest {
    public Integer maxUses;
    public Integer expiresInDays;
}
