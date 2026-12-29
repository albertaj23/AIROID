package com.nexus.core.dto;

import java.util.List;

/** Whose network a valid join code is for. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class JoinPreview {
    public String networkName;
    public List<String> admins;
    public Boolean approveJoins;
}
