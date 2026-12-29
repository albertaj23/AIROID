package com.nexus.core.dto;

/** A UDP address. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class UdpEndpoint {
    public String host;
    public int port;
}
