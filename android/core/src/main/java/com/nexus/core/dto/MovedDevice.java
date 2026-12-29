package com.nexus.core.dto;

/** A device whose group changed (ADR-0012). A null group id means ungrouped and is omitted from JSON. */
public class MovedDevice {
    public String deviceId;
    public String fromGroupId;
    public String toGroupId;
}
