package com.nexus.core.dto;

/** GET /networks/:id/join-code; joinCode is absent when there is none. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class JoinCodeStatus {
    public JoinCode joinCode;
}
