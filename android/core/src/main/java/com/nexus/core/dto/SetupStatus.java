package com.nexus.core.dto;

/** GET /auth/setup (ADR-0008). Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class SetupStatus {
    public Boolean needsSetup;
    /** true when this device must send the setup code printed in the hub terminal */
    public Boolean codeRequired;
    public GoogleConfig google;
    /** Whether sign-up would take a new account; null (off) from hubs before 2.3.0. */
    public Boolean signupOpen;
    /** The hub can send mail, so "Forgot password?" and email confirmation work (2.4.0). */
    public Boolean recovery;
    /** Sign-up asks for an email address (2.4.0). */
    public Boolean emailRequired;
    /** The hub is on the internet (2.4.0). */
    public Boolean hosted;
}
