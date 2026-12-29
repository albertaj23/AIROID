package com.nexus.core.dto;

import java.util.List;
import java.util.Map;

/** The standard device representation (SRS §3.4). Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class Device {
    public String id;
    public String name;
    public String type;
    /** online | offline | unknown */
    public String status;
    /** adapter type, e.g. simulator */
    public String connection;
    public List<Capability> capabilities;
    public Map<String, Object> metadata;
    public Map<String, Object> adapterConfig;
    public List<String> groupIds;
    /** Sent by every hub from 2.2.0. */
    public String networkId;
    public long rev;
    public String createdAt;
    public String updatedAt;
    /** Present only with ?include=state or in realtime payloads. */
    public DeviceState state;
}
