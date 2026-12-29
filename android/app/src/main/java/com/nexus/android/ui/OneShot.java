package com.nexus.android.ui;

/** A LiveData payload that is handled once (navigation, toasts), even after rotation. */
public final class OneShot<T> {
    private final T value;
    private boolean consumed;

    public OneShot(T value) {
        this.value = value;
    }

    /** The value the first time, null afterwards. */
    public synchronized T take() {
        if (consumed) return null;
        consumed = true;
        return value;
    }

    public T peek() {
        return value;
    }
}
