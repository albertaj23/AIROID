package com.nexus.android.ui.network;

import android.view.View;
import android.widget.TextView;
import android.widget.Toast;
import com.nexus.android.R;
import com.nexus.android.ui.Clip;

/**
 * The block ({@code view_made_code}) that shows a code just made. The window holding it must be
 * secure; the copy is marked sensitive so the clipboard preview hides it.
 */
final class MadeCode {
    private MadeCode() {}

    /** Shows {@code code} with its note, or hides the block and wipes the text when null. */
    static void show(View block, String code, String note) {
        TextView value = block.findViewById(R.id.made_code_value);
        value.setText(code == null ? "" : code);
        block.setVisibility(code == null ? View.GONE : View.VISIBLE);
        ((TextView) block.findViewById(R.id.made_code_note)).setText(note == null ? "" : note);
        block.findViewById(R.id.made_code_copy).setOnClickListener(code == null ? null : v -> {
            Clip.copySensitive(v.getContext(), v.getContext().getString(R.string.code_clip_label), code);
            Toast.makeText(v.getContext(), R.string.code_copied, Toast.LENGTH_SHORT).show();
        });
    }
}
