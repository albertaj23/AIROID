package com.nexus.core.dto;

/** The body of the join preview and of joining. Codes are never stored. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class JoinCodeRequest {
    public String code;
}
