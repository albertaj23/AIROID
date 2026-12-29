package com.nexus.core.dto;

import java.util.List;

/** GET /hub/codes. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class HubCodeList {
    public List<HubCode> items;
}
