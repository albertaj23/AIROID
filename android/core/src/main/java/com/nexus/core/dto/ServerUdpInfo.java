package com.nexus.core.dto;

/** What the hub has enabled for UDP devices. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class ServerUdpInfo {
    public UdpEndpoint direct;
    public UdpRelayEndpoint relay;
    /** registering (unconfirmed) | active; with a relay only. */
    public String relayStatus;
}
