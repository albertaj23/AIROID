package com.nexus.core.dto;

import java.util.List;

/** Cursor-paged events. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class EventPage {
    public List<EventRecord> items;
    public String nextCursor;
}
