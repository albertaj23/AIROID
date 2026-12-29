package com.nexus.core.dto;

import java.util.List;

/** Discovery candidates. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class CandidateListResponse {
    public List<DiscoveryCandidate> items;
}
