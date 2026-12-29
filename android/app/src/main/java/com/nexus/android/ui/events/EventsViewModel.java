package com.nexus.android.ui.events;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.OneShot;
import com.nexus.android.ui.UiText;
import com.nexus.core.DeviceStore;
import com.nexus.core.NexusException;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.EventPage;
import com.nexus.core.dto.EventRecord;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executor;

/** The event log, newest first, with cursor paging ("load more", FR-LOG-04). */
public final class EventsViewModel extends ViewModel {
    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<List<EventRecord>> items = new MutableLiveData<>(new ArrayList<>());
    private final MutableLiveData<Boolean> hasMore = new MutableLiveData<>(false);
    private final MutableLiveData<Boolean> loading = new MutableLiveData<>(false);
    private final MutableLiveData<OneShot<UiText>> error = new MutableLiveData<>();
    private final List<EventRecord> loaded = new ArrayList<>();
    private String cursor;
    private boolean started;
    private boolean busy;

    public EventsViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<List<EventRecord>> items() {
        return items;
    }

    public LiveData<Boolean> hasMore() {
        return hasMore;
    }

    public LiveData<Boolean> loading() {
        return loading;
    }

    public LiveData<OneShot<UiText>> error() {
        return error;
    }

    /** Loads the first page once (no-op after rotation). */
    public void start() {
        if (!started) refresh();
    }

    public void refresh() {
        load(true);
    }

    public void loadMore() {
        load(false);
    }

    private synchronized void load(boolean fromStart) {
        if (busy || (!fromStart && cursor == null)) return;
        busy = true;
        started = true;
        String before = fromStart ? null : cursor;
        Live.set(loading, true);
        io.execute(() -> {
            try {
                EventPage page = repository.events(before);
                synchronized (this) {
                    if (fromStart) loaded.clear();
                    if (page != null && page.items != null) loaded.addAll(page.items);
                    cursor = page == null ? null : page.nextCursor;
                    Live.set(items, new ArrayList<>(loaded));
                    Live.set(hasMore, cursor != null);
                }
            } catch (NexusException e) {
                Live.set(error, new OneShot<>(Errors.of(e)));
            } finally {
                synchronized (this) {
                    busy = false;
                }
                Live.set(loading, false);
            }
        });
    }

    /** A group's current name for display, or null (it may have been deleted). */
    public String groupName(String groupId) {
        DeviceStore.Snapshot s = repository.store().getValue();
        com.nexus.core.dto.Group g = s == null || groupId == null ? null : s.groups.get(groupId);
        return g == null ? null : g.name;
    }

    /** A device's current name for display, or null (it may have been removed). */
    public String deviceName(String deviceId) {
        DeviceStore.Snapshot s = repository.store().getValue();
        if (s == null || deviceId == null) return null;
        Device d = s.device(deviceId);
        return d == null ? null : d.name;
    }
}
