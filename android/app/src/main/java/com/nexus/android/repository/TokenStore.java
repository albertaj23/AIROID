package com.nexus.android.repository;

/**
 * Persists hub session tokens (ADR-0003: stored encrypted on Android), one per hub (AND-003). The
 * key is {@link com.nexus.core.ServerConfig#hubKey()} ({@code scheme://host:port}), so a token is
 * only ever read back for the hub that issued it.
 */
public interface TokenStore {
    /** The token saved for {@code hubKey}, or null when there is none or it cannot be decrypted. */
    String load(String hubKey);

    void save(String hubKey, String token);

    void clear(String hubKey);

    /**
     * One-time upgrade from the single-token format (AND-002): a token saved before tokens were
     * scoped is moved to {@code currentHubKey} (the hub that was configured when it was issued), or
     * dropped when no hub is configured. A no-op once done.
     */
    void migrateLegacy(String currentHubKey);
}
