package com.nexus.core.dto;

import java.util.List;

/** GET /user-groups. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class UserGroupList {
    public List<UserGroup> items;
}
