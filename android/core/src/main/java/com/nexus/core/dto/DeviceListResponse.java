package com.nexus.core.dto;

import java.util.List;

/** GET /devices. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class DeviceListResponse {
    public List<Device> items;
}
