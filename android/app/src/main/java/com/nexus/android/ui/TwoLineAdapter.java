package com.nexus.android.ui;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import androidx.annotation.NonNull;
import androidx.recyclerview.widget.DiffUtil;
import androidx.recyclerview.widget.ListAdapter;
import androidx.recyclerview.widget.RecyclerView;
import com.nexus.android.R;
import java.util.Objects;
import java.util.function.Consumer;

/** A list of title/subtitle rows (groups, events). */
public final class TwoLineAdapter extends ListAdapter<TwoLineAdapter.Item, TwoLineAdapter.Holder> {
    /** One row; {@code key} identifies it across updates, {@code payload} goes to the click handler. */
    public static final class Item {
        public final String key;
        public final String title;
        public final String subtitle;
        public final Object payload;
        /** A short status shown beside the title, or null. */
        public final String badge;

        public Item(String key, String title, String subtitle, Object payload) {
            this(key, title, subtitle, payload, null);
        }

        public Item(String key, String title, String subtitle, Object payload, String badge) {
            this.key = key;
            this.title = title;
            this.subtitle = subtitle;
            this.payload = payload;
            this.badge = badge;
        }
    }

    private final Consumer<Item> onClick;

    public TwoLineAdapter(Consumer<Item> onClick) {
        super(new DiffUtil.ItemCallback<Item>() {
            @Override
            public boolean areItemsTheSame(@NonNull Item a, @NonNull Item b) {
                return a.key.equals(b.key);
            }

            @Override
            public boolean areContentsTheSame(@NonNull Item a, @NonNull Item b) {
                return Objects.equals(a.title, b.title) && Objects.equals(a.subtitle, b.subtitle)
                        && Objects.equals(a.badge, b.badge);
            }
        });
        this.onClick = onClick;
    }

    @NonNull
    @Override
    public Holder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        return new Holder(LayoutInflater.from(parent.getContext()).inflate(R.layout.item_two_line, parent, false));
    }

    @Override
    public void onBindViewHolder(@NonNull Holder h, int position) {
        Item item = getItem(position);
        h.title.setText(item.title);
        h.subtitle.setText(item.subtitle);
        h.subtitle.setVisibility(item.subtitle == null || item.subtitle.isEmpty() ? View.GONE : View.VISIBLE);
        h.badge.setText(item.badge);
        h.badge.setVisibility(item.badge == null ? View.GONE : View.VISIBLE);
        if (onClick != null) h.itemView.setOnClickListener(v -> onClick.accept(item));
        h.itemView.setClickable(onClick != null);
    }

    public static final class Holder extends RecyclerView.ViewHolder {
        final TextView title;
        final TextView subtitle;
        final TextView badge;

        Holder(View v) {
            super(v);
            title = v.findViewById(R.id.title);
            subtitle = v.findViewById(R.id.subtitle);
            badge = v.findViewById(R.id.badge);
        }
    }
}
