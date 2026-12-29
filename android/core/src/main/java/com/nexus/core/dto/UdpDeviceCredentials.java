package com.nexus.core.dto;

/** Answer to UDP provision and rotate-key. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class UdpDeviceCredentials {
    public Device device;
    /** Device key, base64url. Shown once: never store or log it. */
    public String key;
    public UdpConnect connect;
}
