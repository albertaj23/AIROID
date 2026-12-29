package com.nexus.core.dto;

import java.util.List;

/** GET /networks/:id/members. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class NetworkMemberList {
    public List<NetworkMember> items;
}
