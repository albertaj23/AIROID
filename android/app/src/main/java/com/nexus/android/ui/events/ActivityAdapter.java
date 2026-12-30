package com.nexus.android.ui.events;

import android.content.Context;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.core.content.ContextCompat;
import androidx.core.view.ViewCompat;
import androidx.core.widget.TextViewCompat;
import androidx.recyclerview.widget.RecyclerView;
import com.google.android.material.button.MaterialButton;
import com.google.android.material.color.MaterialColors;
import com.nexus.android.R;
import com.nexus.core.dto.EventRecord;
import com.nexus.core.present.ActivityRetry;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** The Activity list: a heading per day, then one line per folded change (ported words, no logic). */
final class ActivityAdapter extends RecyclerView.Adapter<RecyclerView.ViewHolder> {
    private static final int DAY = 0;
    private static final int LINE = 1;

    /** What the screen does when a line is tapped or "Try again" is pressed. */
    interface Callbacks {
        void onToggle(String key);

        void onTryAgain(EventRecord event, ActivityRetry.Retry retry);
    }

    /** One row: a day heading (header set) or a line. */
    static final class Row {
        final String header;
        final String key;
        final String title;
        final String subtitle;
        final String description;
        final boolean problem;
        final boolean open;
        final EventRecord event;
        final ActivityRetry.Retry retry;
        /** One sentence per change, when the line folds several. */
        final List<String> changes;
        final String tech;

        private Row(String header, String key, String title, String subtitle, String description, boolean problem,
                boolean open, EventRecord event, ActivityRetry.Retry retry, List<String> changes, String tech) {
            this.header = header;
            this.key = key;
            this.title = title;
            this.subtitle = subtitle;
            this.description = description;
            this.problem = problem;
            this.open = open;
            this.event = event;
            this.retry = retry;
            this.changes = changes;
            this.tech = tech;
        }

        static Row day(String label) {
            return new Row(label, null, null, null, null, false, false, null, null, List.of(), null);
        }

        static Row line(String key, String title, String subtitle, boolean problem, boolean open, EventRecord event,
                ActivityRetry.Retry retry, List<String> changes, String tech) {
            String description = subtitle.isEmpty() ? title : title + ". " + subtitle;
            return new Row(null, key, title, subtitle, description, problem, open, event, retry, changes, tech);
        }

        boolean isHeader() {
            return header != null;
        }
    }

    private final Context context;
    private final Callbacks callbacks;
    private final List<Row> rows = new ArrayList<>();
    /** Lines whose technical details are showing. */
    private final Set<String> techOpen = new HashSet<>();

    ActivityAdapter(Context context, Callbacks callbacks) {
        this.context = context;
        this.callbacks = callbacks;
    }

    void submit(List<Row> next) {
        rows.clear();
        rows.addAll(next);
        notifyDataSetChanged();
    }

    @Override
    public int getItemCount() {
        return rows.size();
    }

    @Override
    public int getItemViewType(int position) {
        return rows.get(position).isHeader() ? DAY : LINE;
    }

    @Override
    public RecyclerView.ViewHolder onCreateViewHolder(ViewGroup parent, int viewType) {
        LayoutInflater inflater = LayoutInflater.from(parent.getContext());
        if (viewType == DAY) return new DayHolder(inflater.inflate(R.layout.item_activity_day, parent, false));
        return new LineHolder(inflater.inflate(R.layout.item_activity_line, parent, false));
    }

    @Override
    public void onBindViewHolder(RecyclerView.ViewHolder holder, int position) {
        Row row = rows.get(position);
        if (holder instanceof DayHolder day) day.bind(row.header);
        else if (holder instanceof LineHolder line) line.bind(row);
    }

    private static final class DayHolder extends RecyclerView.ViewHolder {
        private final TextView day;

        DayHolder(View v) {
            super(v);
            day = v.findViewById(R.id.day);
            ViewCompat.setAccessibilityHeading(day, true);
        }

        void bind(String label) {
            day.setText(label);
        }
    }

    private final class LineHolder extends RecyclerView.ViewHolder {
        private final View line;
        private final TextView title;
        private final TextView badge;
        private final TextView subtitle;
        private final MaterialButton tryAgain;
        private final View expanded;
        private final LinearLayout changes;
        private final MaterialButton details;
        private final TextView tech;
        private final int titleColor;
        private final int problemColor;
        private final int mutedColor;

        LineHolder(View v) {
            super(v);
            line = v.findViewById(R.id.line);
            title = v.findViewById(R.id.title);
            titleColor = title.getCurrentTextColor();
            problemColor = ContextCompat.getColor(v.getContext(), R.color.activity_problem);
            mutedColor = MaterialColors.getColor(v, com.google.android.material.R.attr.colorOnSurfaceVariant, titleColor);
            badge = v.findViewById(R.id.badge);
            subtitle = v.findViewById(R.id.subtitle);
            tryAgain = v.findViewById(R.id.try_again);
            expanded = v.findViewById(R.id.expanded);
            changes = v.findViewById(R.id.changes);
            details = v.findViewById(R.id.details);
            tech = v.findViewById(R.id.tech);
        }

        void bind(Row row) {
            title.setText(row.title);
            title.setTextColor(row.problem ? problemColor : titleColor);
            badge.setText(R.string.activity_problem);
            badge.setVisibility(row.problem ? View.VISIBLE : View.GONE);
            subtitle.setText(row.subtitle);
            subtitle.setVisibility(row.subtitle.isEmpty() ? View.GONE : View.VISIBLE);
            line.setContentDescription(row.description);
            line.setOnClickListener(v -> callbacks.onToggle(row.key));

            boolean retryable = row.retry != null;
            tryAgain.setText(R.string.activity_try_again);
            tryAgain.setVisibility(retryable ? View.VISIBLE : View.GONE);
            tryAgain.setContentDescription(context.getString(R.string.activity_try_again) + ": " + row.title);
            tryAgain.setOnClickListener(v -> callbacks.onTryAgain(row.event, row.retry));

            expanded.setVisibility(row.open ? View.VISIBLE : View.GONE);
            changes.removeAllViews();
            if (row.open) {
                for (String text : row.changes) {
                    TextView t = new TextView(context);
                    t.setText(text);
                    TextViewCompat.setTextAppearance(t, com.google.android.material.R.style.TextAppearance_Material3_BodyMedium);
                    t.setTextColor(mutedColor);
                    t.setPadding(0, 4, 0, 4);
                    changes.addView(t);
                }
            }
            boolean showTech = techOpen.contains(row.key);
            details.setText(R.string.activity_details);
            details.setOnClickListener(v -> {
                if (!techOpen.remove(row.key)) techOpen.add(row.key);
                tech.setText(row.tech);
                tech.setVisibility(techOpen.contains(row.key) ? View.VISIBLE : View.GONE);
            });
            tech.setText(row.tech);
            tech.setVisibility(showTech ? View.VISIBLE : View.GONE);
        }
    }
}
