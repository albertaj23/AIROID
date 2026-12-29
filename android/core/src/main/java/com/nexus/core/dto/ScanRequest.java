package com.nexus.core.dto;

import java.util.List;

/** POST /discovery/scan. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class ScanRequest {
    public List<String> sources;
}
