package com.nexus.android.ui.account;

import com.nexus.android.R;
import com.nexus.android.ui.UiText;

/**
 * Form checks that are about typing, not hub rules: every field filled and the two passwords
 * equal. Length, characters, code format and validity are the hub's to judge (its message is
 * shown), so nothing here duplicates them.
 */
public final class AccountForm {
    private AccountForm() {}

    /** The problem to show, or null when the form can be sent. */
    public static UiText check(String username, String password, String confirm) {
        if (username == null || username.trim().isEmpty() || password == null || password.isEmpty()
                || confirm == null || confirm.isEmpty()) {
            return UiText.res(R.string.account_fields_missing);
        }
        if (!password.equals(confirm)) return UiText.res(R.string.account_passwords_differ);
        return null;
    }

    /** New password + confirmation (change / reset password). */
    public static UiText checkPassword(String password, String confirm) {
        if (password == null || password.isEmpty() || confirm == null || confirm.isEmpty()) {
            return UiText.res(R.string.account_fields_missing);
        }
        if (!password.equals(confirm)) return UiText.res(R.string.account_passwords_differ);
        return null;
    }
}
