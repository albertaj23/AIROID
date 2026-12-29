package com.nexus.core.dto;

/** The relay a hub registers with. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class UdpRelayEndpoint {
    public String host;
    public int port;
    public String hubId;
}
