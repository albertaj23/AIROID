package com.nexus.core;

/**
 * Where a client reads its Bearer token (ADR-0003). Tokens are scoped per hub (AND-003): an
 * {@link ApiClient} or {@link RealtimeClient} only ever asks for the token of its own hub, so a
 * token issued by hub A is never sent to hub B.
 */
@FunctionalInterface
public interface TokenSource {
    /** The session token for {@code hub}, or null when there is none. */
    String tokenFor(ServerConfig hub);
}
