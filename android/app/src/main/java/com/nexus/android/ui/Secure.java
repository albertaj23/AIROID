package com.nexus.android.ui;

import android.app.Dialog;
import android.view.Window;
import android.view.WindowManager;
import androidx.appcompat.app.AlertDialog;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;

/**
 * Keeps passwords, codes and one-time links out of screenshots, screen recordings and the recents
 * preview. A dialog has its own window, so it needs the flag too.
 */
public final class Secure {
    private Secure() {}

    public static void window(Window window) {
        if (window != null) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    public static Dialog show(MaterialAlertDialogBuilder builder) {
        AlertDialog dialog = builder.create();
        window(dialog.getWindow());
        dialog.show();
        return dialog;
    }
}
