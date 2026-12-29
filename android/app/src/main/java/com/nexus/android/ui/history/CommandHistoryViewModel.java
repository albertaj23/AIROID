package com.nexus.android.ui.history;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.OneShot;
import com.nexus.android.ui.UiText;
import com.nexus.core.NexusException;
import com.nexus.core.dto.CommandPage;
import com.nexus.core.dto.CommandRecord;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executor;

/** One device's command history, newest first, with cursor paging (FR-CMD-05, WBS 2.8.2). */
public final class CommandHistoryViewModel extends ViewModel {
    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<List<CommandRecord>> items = new MutableLiveData<>(new ArrayList<>());
    private final MutableLiveData<Boolean> hasMore = new MutableLiveData<>(false);
    private final MutableLiveData<Boolean> loading = new MutableLiveData<>(false);
    private final MutableLiveData<OneShot<UiText>> error = new MutableLiveData<>();
    private final List<CommandRecord> loaded = new ArrayList<>();
    private String deviceId;
    private String cursor;
    private boolean busy;

    public CommandHistoryViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<List<CommandRecord>> items() {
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

    /** Loads the first page once per device (no-op after rotation). */
    public void init(String id) {
        if (id == null || id.equals(deviceId)) return;
        deviceId = id;
        refresh();
    }

    public void refresh() {
        load(true);
    }

    public void loadMore() {
        load(false);
    }

    private synchronized void load(boolean fromStart) {
        if (deviceId == null || busy || (!fromStart && cursor == null)) return;
        busy = true;
        String id = deviceId;
        String before = fromStart ? null : cursor;
        Live.set(loading, true);
        io.execute(() -> {
            try {
                CommandPage page = repository.commandHistory(id, before);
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
}
