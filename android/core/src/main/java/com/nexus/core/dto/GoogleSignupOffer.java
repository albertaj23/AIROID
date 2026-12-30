package com.nexus.core.dto;

/** Google vouched for this person, but there is no account yet. The ticket is a secret: memory only. */
public class GoogleSignupOffer {
    public String ticket;
    public String email;
    public String suggestedUsername;
    public String expiresAt;
}
