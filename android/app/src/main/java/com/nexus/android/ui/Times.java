package com.nexus.android.ui;

import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.Locale;

/** Display formatting of hub timestamps (ISO-8601 UTC) and wall-clock times, in a given zone. */
public final class Times {
    private static final DateTimeFormatter CLOCK = DateTimeFormatter.ofPattern("HH:mm:ss", Locale.ROOT);
    private static final DateTimeFormatter DATE_TIME = DateTimeFormatter.ofPattern("MMM d, HH:mm", Locale.US);

    private Times() {}

    /** "HH:MM:SS" for epoch milliseconds (the sync indicator). */
    public static String clock(long epochMs, ZoneId zone) {
        return CLOCK.format(Instant.ofEpochMilli(epochMs).atZone(zone));
    }

    /** "Dec 23, 10:15" for a hub timestamp; the raw text if it does not parse; "" for null. */
    public static String dateTime(String iso, ZoneId zone) {
        if (iso == null) return "";
        try {
            return DATE_TIME.format(Instant.parse(iso).atZone(zone));
        } catch (DateTimeParseException e) {
            return iso;
        }
    }
}
