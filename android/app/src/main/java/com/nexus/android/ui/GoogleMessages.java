package com.nexus.android.ui;

import com.nexus.android.R;
import com.nexus.android.system.GoogleIdTokens;

/** What to say when the phone could not give a Google ID token. */
public final class GoogleMessages {
    private GoogleMessages() {}

    public static UiText of(GoogleIdTokens.Failure failure) {
        switch (failure) {
            case CANCELLED:
                return UiText.res(R.string.google_cancelled);
            case NO_ACCOUNT:
                return UiText.res(R.string.google_no_account);
            case HUB_UNREACHABLE:
                return UiText.res(R.string.google_hub_unreachable);
            default:
                return UiText.res(R.string.google_failed);
        }
    }
}
