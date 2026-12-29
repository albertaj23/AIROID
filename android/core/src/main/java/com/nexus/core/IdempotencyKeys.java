package com.nexus.core;

import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Command idempotency keys (CCR-REV-001, contract 1.1.0, {@code ^[A-Za-z0-9_-]{8,64}$}). The client
 * creates one fresh key per user action and reuses it only for automatic retries of that attempt.
 */
public final class IdempotencyKeys {
    public static final Pattern PATTERN = Pattern.compile("^[A-Za-z0-9_-]{8,64}$");

    private IdempotencyKeys() {}

    /** A new random key (a UUID, 36 chars of hex digits and '-'). */
    public static String newKey() {
        return UUID.randomUUID().toString();
    }

    public static boolean isValid(String key) {
        return key != null && PATTERN.matcher(key).matches();
    }
}
