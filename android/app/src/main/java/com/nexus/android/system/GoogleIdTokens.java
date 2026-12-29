package com.nexus.android.system;

import android.app.Activity;

/** Asks the phone for a Google ID token (ADR-0014). An interface so tests use a fake. */
public interface GoogleIdTokens {
    enum Failure { CANCELLED, NO_ACCOUNT, FAILED }

    /** Exactly one method is called, on the main thread. */
    interface Callback {
        void onToken(String idToken);

        void onFailure(Failure failure);
    }

    /** @param serverClientId the hub's web client id ({@code GET /auth/setup}), the token's audience */
    void request(Activity activity, String serverClientId, Callback callback);
}
