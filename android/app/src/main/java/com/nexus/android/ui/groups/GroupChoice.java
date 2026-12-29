package com.nexus.android.ui.groups;

import android.content.Context;
import android.view.View;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import com.nexus.android.R;
import com.nexus.core.dto.Group;
import java.util.Comparator;
import java.util.List;

/**
 * The single-choice group picker of Add device and Edit device (ADR-0011, design §18.4): a radio
 * list with "No group" first. A device is in at most one group, so there is never a multi-select.
 */
public final class GroupChoice {
    private static final String NONE = "";

    private GroupChoice() {}

    /** Fills {@code radios} with "No group" and one radio per group; {@code selectedId} (null = none) is checked. */
    public static void bind(RadioGroup radios, List<Group> groups, String selectedId) {
        Context c = radios.getContext();
        radios.removeAllViews();
        RadioButton checked = add(radios, c.getString(R.string.groups_no_group), NONE);
        groups.stream().sorted(Comparator.comparing((Group g) -> g.name == null ? "" : g.name.toLowerCase()))
                .forEach(g -> {
                    RadioButton b = add(radios, g.name, g.id);
                    if (g.id.equals(selectedId)) radios.check(b.getId());
                });
        if (radios.getCheckedRadioButtonId() == View.NO_ID) radios.check(checked.getId());
    }

    private static RadioButton add(RadioGroup radios, String label, String tag) {
        RadioButton b = new RadioButton(radios.getContext());
        b.setId(View.generateViewId());
        b.setTag(tag);
        b.setText(label);
        radios.addView(b);
        return b;
    }

    /** The chosen group id, or null for "No group". */
    public static String selected(RadioGroup radios) {
        View b = radios.findViewById(radios.getCheckedRadioButtonId());
        Object tag = b == null ? null : b.getTag();
        return tag == null || NONE.equals(tag) ? null : (String) tag;
    }
}
