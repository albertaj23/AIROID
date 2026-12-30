package com.nexus.core.dto;

/** POST /auth/google/token. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class GoogleTokenRequest {
    public String idToken;
    public String clientType;
    /** The nonce the ID token carries (2.4.0). */
    public String nonce;
    /** true: an unknown account may be answered with an offer to create it (2.4.0). */
    public Boolean offerSignup;
}
