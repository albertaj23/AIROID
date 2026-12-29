package com.nexus.core.dto;

/** Google sign-in for the signed-in account. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class GoogleAccountStatus {
    public Boolean configured;
    public Boolean linked;
    /** The linked Google address (contract 2.1.0). */
    public String email;
    /** Whether the account has a password; linking then asks for it (2.1.0). */
    public Boolean hasPassword;
}
