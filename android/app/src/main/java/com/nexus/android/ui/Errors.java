package com.nexus.android.ui;

import com.nexus.android.R;
import com.nexus.core.ConnectivityException;
import com.nexus.core.NexusApiException;
import com.nexus.core.NexusException;

/** Maps core failures to messages: the server's error.message verbatim, or a connectivity hint. */
public final class Errors {
    private Errors() {}

    public static UiText of(NexusException e) {
        if (e instanceof ConnectivityException) return UiText.res(R.string.error_unreachable);
        if (e instanceof NexusApiException) {
            NexusApiException api = (NexusApiException) e;
            if (api.isConflict() && api.details().containsKey("commandId")) {
                // CCR-REV-001: the idempotency key already belongs to a different command.
                return UiText.res(R.string.error_command_conflict);
            }
            if (api.status() >= 300 && api.status() < 400) return UiText.res(R.string.error_redirected);
            if (NexusApiException.UNKNOWN.equals(api.code()) || NexusApiException.INVALID_RESPONSE.equals(api.code())) {
                return UiText.res(R.string.error_unexpected, api.status());
            }
            return UiText.raw(api.userMessage()); // the hub's message, plus validation issues
        }
        return UiText.res(R.string.error_unexpected, 0);
    }
}
