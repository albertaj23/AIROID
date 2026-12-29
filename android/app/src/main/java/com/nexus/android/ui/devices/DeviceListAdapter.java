package com.nexus.android.ui.devices;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import androidx.annotation.NonNull;
import androidx.core.view.ViewCompat;
import androidx.recyclerview.widget.DiffUtil;
import androidx.recyclerview.widget.ListAdapter;
import androidx.recyclerview.widget.RecyclerView;
import com.nexus.android.R;
import com.nexus.android.ui.DeviceUi;
import com.nexus.core.dto.Device;
import com.nexus.core.present.DevicePresenter;
import java.util.Objects;
import java.util.function.Consumer;

/** Section headers (device type) and device rows with a status dot. */
public final class DeviceListAdapter extends ListAdapter<DevicePresenter.Row, RecyclerView.ViewHolder> {
    private static final int HEADER = 0;
    private static final int DEVICE = 1;

    private final Consumer<Device> onClick;

    public DeviceListAdapter(Consumer<Device> onClick) {
        super(new DiffUtil.ItemCallback<DevicePresenter.Row>() {
            @Override
            public boolean areItemsTheSame(@NonNull DevicePresenter.Row a, @NonNull DevicePresenter.Row b) {
                return a.key().equals(b.key());
            }

            @Override
            public boolean areContentsTheSame(@NonNull DevicePresenter.Row a, @NonNull DevicePresenter.Row b) {
                if (a.isHeader()) return true;
                Device x = a.device;
                Device y = b.device;
                return x.rev == y.rev && Objects.equals(x.status, y.status) && Objects.equals(x.name, y.name)
                        && (x.state == null ? -1 : x.state.version) == (y.state == null ? -1 : y.state.version);
            }
        });
        this.onClick = onClick;
    }

    @Override
    public int getItemViewType(int position) {
        return getItem(position).isHeader() ? HEADER : DEVICE;
    }

    @NonNull
    @Override
    public RecyclerView.ViewHolder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        LayoutInflater inflater = LayoutInflater.from(parent.getContext());
        if (viewType == HEADER) {
            View header = inflater.inflate(R.layout.item_section_header, parent, false);
            ViewCompat.setAccessibilityHeading(header, true);
            return new RecyclerView.ViewHolder(header) {};
        }
        return new DeviceHolder(inflater.inflate(R.layout.item_device, parent, false));
    }

    @Override
    public void onBindViewHolder(@NonNull RecyclerView.ViewHolder holder, int position) {
        DevicePresenter.Row row = getItem(position);
        if (row.isHeader()) {
            ((TextView) holder.itemView).setText(DeviceUi.typeLabel(row.header));
            return;
        }
        DeviceHolder h = (DeviceHolder) holder;
        Device d = row.device;
        h.name.setText(d.name);
        h.summary.setText(DeviceUi.summary(h.itemView.getContext(), d));
        DeviceUi.tintStatus(h.dot, d.status);
        h.itemView.setOnClickListener(v -> onClick.accept(d));
    }

    static final class DeviceHolder extends RecyclerView.ViewHolder {
        final TextView name;
        final TextView summary;
        final View dot;

        DeviceHolder(View v) {
            super(v);
            name = v.findViewById(R.id.name);
            summary = v.findViewById(R.id.summary);
            dot = v.findViewById(R.id.status_dot);
        }
    }
}
