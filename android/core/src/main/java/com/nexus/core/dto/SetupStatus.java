package com.nexus.core.dto;

/** GET /auth/setup (ADR-0008). Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class SetupStatus {
    public Boolean needsSetup;
    /** true when this device must send the setup code printed in the hub terminal */
    public Boolean codeRequired;
    public GoogleConfig google;
    /** Whether sign-up would take a new account; null (off) from hubs before 2.3.0. */
    public Boolean signupOpen;
}
