package com.nexus.android.ui.groups;

import android.view.DragEvent;
import android.view.View;
import java.util.List;
import java.util.function.BiConsumer;

/**
 * The drop-target behaviour of one section (design §19.5): it accepts only member-chip drags,
 * highlights itself ({@code activated}) while hovered and reports a drop. {@link #handle} holds the
 * logic apart from {@link DragEvent}, which tests cannot construct.
 */
public class DropListener implements View.OnDragListener {
    private final String target;
    private final BiConsumer<List<String>, String> onDrop;

    public DropListener(String target, BiConsumer<List<String>, String> onDrop) {
        this.target = target;
        this.onDrop = onDrop;
    }

    @Override
    public boolean onDrag(View v, DragEvent event) {
        return handle(v, event.getAction(), event.getLocalState());
    }

    public boolean handle(View v, int action, Object localState) {
        if (!(localState instanceof DragPayload)) return false;
        switch (action) {
            case DragEvent.ACTION_DRAG_STARTED:
                return true;
            case DragEvent.ACTION_DRAG_ENTERED:
                v.setActivated(true);
                return true;
            case DragEvent.ACTION_DRAG_EXITED:
            case DragEvent.ACTION_DRAG_ENDED:
                v.setActivated(false);
                return true;
            case DragEvent.ACTION_DROP:
                v.setActivated(false);
                onDrop.accept(((DragPayload) localState).deviceIds, target);
                return true;
            default:
                return true;
        }
    }
}
