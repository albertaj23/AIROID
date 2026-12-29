package com.nexus.android.ui.groups;

import android.view.DragEvent;
import android.view.View;
import androidx.recyclerview.widget.RecyclerView;

/**
 * Scrolls the list while a drag hovers near its top or bottom edge; platform drag and drop does not.
 * {@link #wrap} lets every drop target (the deepest view gets the location events) feed it.
 */
final class DragAutoScroll {
    private static final long FRAME_MS = 16;
    private final RecyclerView list;
    private final int edge;
    private final int step;
    private int direction;
    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            if (direction == 0) return;
            list.scrollBy(0, direction * step);
            list.postDelayed(this, FRAME_MS);
        }
    };

    DragAutoScroll(RecyclerView list) {
        this.list = list;
        float density = list.getResources().getDisplayMetrics().density;
        edge = (int) (64 * density);
        step = Math.max(1, (int) (8 * density));
    }

    View.OnDragListener wrap(View.OnDragListener inner) {
        return (v, event) -> {
            switch (event.getAction()) {
                case DragEvent.ACTION_DRAG_LOCATION:
                    hover(v, event.getY());
                    break;
                case DragEvent.ACTION_DROP:
                case DragEvent.ACTION_DRAG_ENDED:
                    set(0);
                    break;
                default:
                    break;
            }
            return inner.onDrag(v, event);
        };
    }

    private void hover(View target, float y) {
        float inList = target == list ? y : target.getTop() + y;
        set(inList < edge ? -1 : inList > list.getHeight() - edge ? 1 : 0);
    }

    private void set(int next) {
        if (next == direction) return;
        direction = next;
        list.removeCallbacks(tick);
        if (next != 0) list.post(tick);
    }
}
