package com.nexus.core.dto;

import java.util.List;

/** POST /discovery/candidates/:id/approve. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class ApproveCandidateRequest {
    public String name;
    public List<String> groupIds;
    public String networkId;
}
