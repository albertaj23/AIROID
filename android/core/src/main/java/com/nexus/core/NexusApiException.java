package com.nexus.core;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * The hub answered with an error (contract {@code { error: { code, message, details? } }}), or with
 * a body this client cannot read. Clients switch on {@link #code()}, and show {@link #getMessage()}.
 */
public class NexusApiException extends NexusException {
    private static final long serialVersionUID = 1L;

    /** The error body was missing or not the contract shape (e.g. a proxy's HTML page). */
    public static final String UNKNOWN = "UNKNOWN";
    /** A 2xx response whose body could not be parsed into the expected DTO. */
    public static final String INVALID_RESPONSE = "INVALID_RESPONSE";

    private final int status;
    private final String code;
    private final transient Map<String, Object> details;
    private long retryAfterSeconds;

    public NexusApiException(int status, String code, String message, Map<String, Object> details) {
        this(status, code, message, details, null);
    }

    public NexusApiException(int status, String code, String message, Map<String, Object> details, Throwable cause) {
        super(message, cause);
        this.status = status;
        this.code = code;
        this.details = details == null ? Collections.emptyMap() : Collections.unmodifiableMap(details);
    }

    NexusApiException retryAfter(long seconds) {
        this.retryAfterSeconds = seconds;
        return this;
    }

    /** The hub's {@code retry-after} in seconds (429); 0 when it sent none. */
    public long retryAfterSeconds() {
        return retryAfterSeconds;
    }

    /** {@code details.reason} of a conflict (e.g. username_taken), or "". */
    public String reason() {
        Object reason = details.get("reason");
        return reason == null ? "" : reason.toString();
    }

    /** HTTP status; 0 when the failure was a malformed success body ({@link #INVALID_RESPONSE}). */
    public int status() {
        return status;
    }

    /** One of the contract error codes, or {@link #UNKNOWN} / {@link #INVALID_RESPONSE}. */
    public String code() {
        return code;
    }

    /** Machine-readable extras from the error body; empty when absent. */
    public Map<String, Object> details() {
        return details;
    }

    /** The session is missing, expired or revoked: the app must log in again. */
    public boolean isUnauthenticated() {
        return status == 401 || "UNAUTHENTICATED".equals(code);
    }

    /** 409 CONFLICT, e.g. an idempotency key reused with a different payload (CCR-REV-001). */
    public boolean isConflict() {
        return status == 409 || "CONFLICT".equals(code);
    }

    /** 403 FORBIDDEN: an admin-only call by a member, a wrong setup code. */
    public boolean isForbidden() {
        return status == 403 || "FORBIDDEN".equals(code);
    }

    /** 404 NOT_FOUND, e.g. a session, user or invite that no longer exists. */
    public boolean isNotFound() {
        return status == 404 || "NOT_FOUND".equals(code);
    }

    /** 410 GONE: a join or reset link that was used, replaced or has expired. */
    public boolean isGone() {
        return status == 410 || "GONE".equals(code);
    }

    /** 429 RATE_LIMITED (sign-in, setup and sign-up are rate-limited). */
    public boolean isRateLimited() {
        return status == 429 || "RATE_LIMITED".equals(code);
    }

    /** 400 VALIDATION_FAILED: the hub rejected the input (see {@link #issues()}). */
    public boolean isValidation() {
        return status == 400 || "VALIDATION_FAILED".equals(code);
    }

    /**
     * {@code details.issues} of a validation error as "field: message" lines (the field is the
     * last segment of the hub's path, e.g. {@code body.password} → {@code password}); empty when
     * there are none.
     */
    public List<String> issues() {
        Object raw = details.get("issues");
        if (!(raw instanceof List<?> list)) return List.of();
        List<String> out = new ArrayList<>();
        for (Object o : list) {
            if (!(o instanceof Map<?, ?> issue)) continue;
            Object message = issue.get("message");
            if (message == null) continue;
            Object path = issue.get("path");
            String field = path == null ? "" : path.toString();
            int dot = field.lastIndexOf('.');
            if (dot >= 0) field = field.substring(dot + 1);
            out.add(field.isEmpty() ? message.toString() : field + ": " + message);
        }
        return out;
    }

    /**
     * The text to show a person: the hub's {@code error.message}, followed by the
     * {@link #issues()} of a validation error, if any. The client adds no rules of its own.
     */
    public String userMessage() {
        List<String> issues = issues();
        if (issues.isEmpty()) return getMessage();
        return getMessage() + " (" + String.join("; ", issues) + ")";
    }

    @Override
    public String toString() {
        return "NexusApiException{" + status + " " + code + ": " + getMessage() + "}";
    }
}
