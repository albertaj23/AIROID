package com.nexus.core;

/** Base of the checked failures {@link ApiClient} throws: a server error or a connectivity failure. */
public abstract class NexusException extends Exception {
    private static final long serialVersionUID = 1L;

    protected NexusException(String message, Throwable cause) {
        super(message, cause);
    }
}
