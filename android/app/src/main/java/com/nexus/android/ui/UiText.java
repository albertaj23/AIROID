package com.nexus.android.ui;

import android.content.Context;
import androidx.annotation.PluralsRes;
import androidx.annotation.StringRes;
import java.util.Arrays;
import java.util.Objects;

/** A user-visible message: a string resource (with args) or text from the server's error.message. */
public final class UiText {
    @StringRes private final int res;
    private final Object[] args;
    private final String raw;
    /** A plurals resource (0 for none) and its quantity. */
    @PluralsRes private final int plural;
    private final int quantity;

    private UiText(int res, Object[] args, String raw) {
        this(res, args, raw, 0, 0);
    }

    private UiText(int res, Object[] args, String raw, int plural, int quantity) {
        this.res = res;
        this.args = args;
        this.raw = raw;
        this.plural = plural;
        this.quantity = quantity;
    }

    /** A plurals resource, e.g. "1 other session" / "2 other sessions". */
    public static UiText plural(@PluralsRes int res, int quantity, Object... args) {
        return new UiText(0, args, null, res, quantity);
    }

    public static UiText res(@StringRes int res, Object... args) {
        return new UiText(res, args, null);
    }

    public static UiText raw(String text) {
        return new UiText(0, new Object[0], text);
    }

    public String resolve(Context context) {
        if (raw != null) return raw;
        if (plural != 0) return context.getResources().getQuantityString(plural, quantity, args);
        return context.getString(res, args);
    }

    @Override
    public boolean equals(Object o) {
        if (!(o instanceof UiText)) return false;
        UiText t = (UiText) o;
        return res == t.res && plural == t.plural && quantity == t.quantity && Objects.equals(raw, t.raw) && Arrays.equals(args, t.args);
    }

    @Override
    public int hashCode() {
        return Objects.hash(res, plural, quantity, raw, Arrays.hashCode(args));
    }

    @Override
    public String toString() {
        return raw != null ? raw : "res:" + res + Arrays.toString(args);
    }
}
