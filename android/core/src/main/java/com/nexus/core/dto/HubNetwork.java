package com.nexus.core.dto;

import java.util.List;

/** A network as the hub's owner sees it: names and counts. Mirrors the contracts schema; absent optional fields are omitted from JSON. */
public class HubNetwork extends Network {
    public List<Admin> admins;
    public Integer memberCount;
    public Integer deviceCount;

    public static class Admin {
        public String userId;
        public String username;
        public Boolean disabled;
    }
}
