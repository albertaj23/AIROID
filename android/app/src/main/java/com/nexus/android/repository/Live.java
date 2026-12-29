package com.nexus.android.repository;

import android.os.Looper;
import androidx.lifecycle.MutableLiveData;

/** Sets a LiveData value from any thread: synchronously on the main thread, posted otherwise. */
public final class Live {
    private Live() {}

    public static <T> void set(MutableLiveData<T> live, T value) {
        if (Looper.myLooper() == Looper.getMainLooper()) live.setValue(value);
        else live.postValue(value);
    }
}
