package com.nexus.android.ui.groups;

import android.content.Context;
import androidx.appcompat.app.AlertDialog;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.nexus.android.R;

/** "Move Hall light from Kitchen to Living room?" with Move and Cancel (ADR-0011, design §18.4). */
public final class MoveConfirm {
    private MoveConfirm() {}

    /**
     * @param onMove   runs after "Move"
     * @param onCancel runs after "Cancel" or dismissing the dialog (may be null)
     */
    public static AlertDialog show(Context context, String device, String from, String to, Runnable onMove, Runnable onCancel) {
        boolean[] moved = {false};
        AlertDialog dialog = new MaterialAlertDialogBuilder(context)
                .setTitle(context.getString(R.string.move_title, device, from, to))
                .setPositiveButton(R.string.move_confirm, (d, w) -> {
                    moved[0] = true;
                    onMove.run();
                })
                .setNegativeButton(R.string.cancel, null)
                .setOnDismissListener(d -> {
                    if (!moved[0] && onCancel != null) onCancel.run();
                })
                .create();
        dialog.show();
        return dialog;
    }
}
