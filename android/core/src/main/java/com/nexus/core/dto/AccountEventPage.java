package com.nexus.core.dto;

import java.util.List;

/** Cursor page of account events. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class AccountEventPage {
    public List<AccountEvent> items;
    public String nextCursor;
}
