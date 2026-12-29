package com.nexus.core;

/**
 * The setup code as a person types them (ADR-0008): 10 characters shown as
 * {@code XXXXX-XXXXX}. Lower case and a missing dash are fine; the hub normalises and checks the
 * code, so this only drops whitespace (including a space typed instead of the dash) and upper-cases
 * for display. It never validates: the hub's error message is what the person sees.
 *
 * <p>Codes are typed only. They are never read from a link, a QR code or the clipboard by this app,
 * never logged and never stored.
 */
public final class OneTimeCode {
    private OneTimeCode() {}

    /** The typed code without whitespace, upper-cased; "" for null. */
    public static String clean(String typed) {
        if (typed == null) return "";
        StringBuilder out = new StringBuilder(typed.length());
        for (int i = 0; i < typed.length(); i++) {
            char c = typed.charAt(i);
            if (!Character.isWhitespace(c)) out.append(c);
        }
        return out.toString().toUpperCase(java.util.Locale.ROOT);
    }
}
