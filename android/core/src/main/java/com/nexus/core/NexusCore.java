package com.nexus.core;

/** Constants shared by the Android client core (ADR-0001: pure Java, no Android imports). */
public final class NexusCore {
    public static final String API_PREFIX = "/api/v1";

    private NexusCore() {}

    /** Builds the base URL for a hub at host:port (manual server configuration, SRS §8.2). */
    public static String baseUrl(String host, int port) {
        return ServerConfig.of(host, port).baseUrl();
    }
}
