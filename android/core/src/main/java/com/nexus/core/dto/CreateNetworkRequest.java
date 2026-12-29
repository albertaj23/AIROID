package com.nexus.core.dto;

/** POST /networks. The hub code is typed; never stored. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class CreateNetworkRequest {
    public String name;
    public String hubCode;
}
