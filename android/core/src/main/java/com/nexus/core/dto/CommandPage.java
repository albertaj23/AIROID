package com.nexus.core.dto;

import java.util.List;

/** Cursor-paged command history. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class CommandPage {
    public List<CommandRecord> items;
    public String nextCursor;
}
