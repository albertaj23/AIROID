package com.nexus.core.dto;

/** The new network and, this once, its join code. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class CreateNetworkResponse {
    public Network network;
    public IssuedJoinCode joinCode;
}
