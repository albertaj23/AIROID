package com.nexus.core.dto;

/** How the hub sends mail. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class MailStatus {
    /** smtp | file | none */
    public String transport;
}
