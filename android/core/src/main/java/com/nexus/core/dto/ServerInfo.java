package com.nexus.core.dto;

import java.util.List;

/** GET /server/info. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class ServerInfo {
    public String name;
    public String version;
    public int protocolVersion;
    public String bootId;
    public String startedAt;
    public boolean lan;
    public List<String> urls;
    public boolean mdns;
    /** Admins only, when UDP devices are enabled. */
    public ServerUdpInfo udp;
}
