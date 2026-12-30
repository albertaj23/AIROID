package com.nexus.core.dto;

/** POST /auth/google/nonce. Single use; goes into the next Google ID token. */
public class GoogleNonce {
    public String nonce;
    public String expiresAt;
}
