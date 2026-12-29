package com.nexus.core.dto;

/** How a UDP device reaches the hub. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class UdpConnect {
    /** direct | relay */
    public String mode;
    public String host;
    public int port;
    /** Relay mode only. */
    public String hubId;
}
