package com.nexus.core.dto;

import java.util.List;

/** What the signed-in account may use. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class Access {
    public boolean admin;
    public List<String> deviceGroupIds;
    /** The account's memberships; null from hubs before 2.2.0. */
    public List<NetworkMembership> networks;
}
