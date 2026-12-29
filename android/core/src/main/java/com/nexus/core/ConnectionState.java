package com.nexus.core;

/** Realtime connection state shown by the global banner (FR-UI-07). */
public enum ConnectionState {
    /** First connection attempt after {@link RealtimeClient#start()}. */
    CONNECTING,
    /** Hello received, subscribed and the snapshot merged: the store is live. */
    ONLINE,
    /** The connection dropped; a retry is scheduled or running (ADR-0004 backoff). */
    RECONNECTING,
    /** Stopped, or in the background without a connection; nothing is scheduled. */
    OFFLINE,
    /** The hub rejected the token (401 on upgrade or close code 4001). No retries: log in again. */
    UNAUTHENTICATED
}
