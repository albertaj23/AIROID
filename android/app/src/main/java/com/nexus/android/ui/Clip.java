package com.nexus.android.ui;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.os.Build;
import android.os.PersistableBundle;

/** Copies a secret (a one-time link or a device key), hidden from clipboard previews. */
public final class Clip {
    private Clip() {}

    public static void copySensitive(Context context, String label, String text) {
        ClipData clip = ClipData.newPlainText(label, text);
        if (Build.VERSION.SDK_INT >= 33) {
            PersistableBundle extras = new PersistableBundle();
            extras.putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true);
            clip.getDescription().setExtras(extras);
        }
        context.getSystemService(ClipboardManager.class).setPrimaryClip(clip);
    }
}
