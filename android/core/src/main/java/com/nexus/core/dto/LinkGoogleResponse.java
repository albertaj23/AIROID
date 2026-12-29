package com.nexus.core.dto;

/** Answer to linking Google. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class LinkGoogleResponse {
    public Boolean linked;
    public String authorizationUrl;
}
