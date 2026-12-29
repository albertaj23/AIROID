package com.nexus.core.dto;

/** Google sign-in settings; clientId is the server client id. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class GoogleConfig {
    public String clientId;
    public Boolean web;
}
