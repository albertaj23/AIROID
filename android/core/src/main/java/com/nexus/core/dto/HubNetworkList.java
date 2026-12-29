package com.nexus.core.dto;

import java.util.List;

/** GET /hub/networks. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class HubNetworkList {
    public List<HubNetwork> items;
}
