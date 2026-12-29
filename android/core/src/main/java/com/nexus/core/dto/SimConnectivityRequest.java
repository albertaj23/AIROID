package com.nexus.core.dto;

/** POST /simulator/devices/:id/connectivity. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class SimConnectivityRequest {
    public Boolean online;
}
