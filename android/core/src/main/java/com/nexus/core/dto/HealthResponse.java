package com.nexus.core.dto;

/** GET /health. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class HealthResponse {
    public String status;
    public String version;
    public double uptimeSeconds;
}
