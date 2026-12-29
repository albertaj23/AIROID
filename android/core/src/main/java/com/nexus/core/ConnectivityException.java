package com.nexus.core;

import java.io.IOException;

/** The hub could not be reached (refused, timed out, reset, no route): no HTTP response at all. */
public class ConnectivityException extends NexusException {
    private static final long serialVersionUID = 1L;

    public ConnectivityException(IOException cause) {
        super("Cannot reach the server: " + describe(cause), cause);
    }

    private static String describe(IOException e) {
        String m = e.getMessage();
        return m == null || m.isBlank() ? e.getClass().getSimpleName() : m;
    }
}
