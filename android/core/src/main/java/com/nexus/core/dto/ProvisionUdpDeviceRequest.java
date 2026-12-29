package com.nexus.core.dto;

/** POST /devices/udp/provision. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class ProvisionUdpDeviceRequest {
    public String name;
    public String type;
    /** direct | relay */
    public String via;
    public String networkId;
}
