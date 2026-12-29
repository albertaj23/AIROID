package com.nexus.core.dto;

import java.util.List;

/** GET /networks. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class NetworkList {
    public List<MyNetwork> items;
}
