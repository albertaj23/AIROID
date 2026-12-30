package com.nexus.android.ui.events;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MediatorLiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.R;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.OneShot;
import com.nexus.android.ui.UiText;
import com.nexus.core.DeviceStore;
import com.nexus.core.NexusException;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.CommandRequest;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.EventPage;
import com.nexus.core.dto.EventRecord;
import com.nexus.core.dto.Group;
import com.nexus.core.present.ActivityAccessRules;
import com.nexus.core.present.ActivityFeed;
import com.nexus.core.present.ActivityRetry;
import com.nexus.core.present.ActivityWords;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executor;
import java.util.function.LongSupplier;

/**
 * Activity: the event log, newest first, with cursor paging ("Load more", FR-LOG-04), the chips
 * (All, Devices, Problems, By people) and "Try again" on failures (FR-CMD-05). Words, folding and
 * days are the core's; this decides what is loaded and what may be shown.
 */
public final class EventsViewModel extends ViewModel {
    private final NexusRepository repository;
    private final Executor io;
    private final LongSupplier clock;
    private final ZoneId zone;
    private final MutableLiveData<List<EventRecord>> items = new MutableLiveData<>(new ArrayList<>());
    private final MutableLiveData<Boolean> hasMore = new MutableLiveData<>(false);
    private final MutableLiveData<Boolean> loading = new MutableLiveData<>(false);
    private final MutableLiveData<Boolean> failed = new MutableLiveData<>(false);
    private final MutableLiveData<OneShot<UiText>> error = new MutableLiveData<>();
    private final MutableLiveData<OneShot<UiText>> message = new MutableLiveData<>();
    private final MutableLiveData<String> filter = new MutableLiveData<>(null);
    private final MutableLiveData<Set<String>> opened = new MutableLiveData<>(Collections.emptySet());
    private final MediatorLiveData<Boolean> allowed = new MediatorLiveData<>();
    private final MediatorLiveData<List<ActivityFeed.Day>> days = new MediatorLiveData<>();
    private final List<EventRecord> loaded = new ArrayList<>();
    private String cursor;
    private boolean started;
    private boolean busy;
    /** Bumped when access goes, so a page that was on its way is dropped. */
    private int generation;
    /** Devices a "Try again" is on its way to: a second tap must not send it twice. */
    private final Set<String> sending = new HashSet<>();
    private Set<String> hiddenNow = Collections.emptySet();
    private String selectedNow;
    private boolean allowedNow = true;

    public EventsViewModel(NexusRepository repository, Executor io) {
        this(repository, io, System::currentTimeMillis, ZoneId.systemDefault());
    }

    public EventsViewModel(NexusRepository repository, Executor io, LongSupplier clock, ZoneId zone) {
        this.repository = repository;
        this.io = io;
        this.clock = clock;
        this.zone = zone;
        allowed.setValue(true);
        // The sources are connected while the screen observes days(), so a change made while it is
        // stopped is delivered again when it starts.
        days.addSource(repository.hiddenActivityNetworks(), h -> {
            hiddenNow = h == null ? Collections.emptySet() : h;
            applyAccess();
            rebuild();
        });
        days.addSource(repository.selectedNetwork(), n -> {
            selectedNow = n;
            applyAccess();
            rebuild();
        });
        days.addSource(items, x -> rebuild());
        days.addSource(filter, x -> rebuild());
        days.addSource(opened, x -> rebuild());
        days.addSource(repository.store(), x -> rebuild());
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

    /** True when the first page could not be loaded, so the screen says so. */
    public LiveData<Boolean> failed() {
        return failed;
    }

    public LiveData<OneShot<UiText>> error() {
        return error;
    }

    /** The result of a "Try again" command. */
    public LiveData<OneShot<UiText>> message() {
        return message;
    }

    /** The chip on: a group id ("device", "problem", "people") or null for All. */
    public LiveData<String> filter() {
        return filter;
    }

    /** Keys of the lines the person has opened. */
    public LiveData<Set<String>> opened() {
        return opened;
    }

    /** The lines and days on screen: the chip, the lines the person may see, folded and dated. */
    public LiveData<List<ActivityFeed.Day>> days() {
        return days;
    }

    /** False when the network on screen hides its activity from this account (access removed while open). */
    public LiveData<Boolean> allowed() {
        return allowed;
    }

    public void setFilter(String category) {
        Live.set(filter, category);
    }

    public void toggleOpen(String key) {
        Set<String> next = new HashSet<>(opened.getValue() == null ? Collections.emptySet() : opened.getValue());
        if (!next.remove(key)) next.add(key);
        Live.set(opened, Collections.unmodifiableSet(next));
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
        if (busy || (!fromStart && cursor == null) || !allowedNow) return;
        busy = true;
        started = true;
        String before = fromStart ? null : cursor;
        int gen = generation;
        Live.set(loading, true);
        io.execute(() -> {
            try {
                EventPage page = repository.events(before);
                synchronized (this) {
                    if (gen != generation) return;
                    if (fromStart) loaded.clear();
                    if (page != null && page.items != null) loaded.addAll(page.items);
                    cursor = page == null ? null : page.nextCursor;
                    Live.set(items, new ArrayList<>(loaded));
                    Live.set(hasMore, cursor != null);
                    Live.set(failed, false);
                }
            } catch (NexusException e) {
                Live.set(failed, loaded.isEmpty());
                Live.set(error, new OneShot<>(Errors.of(e)));
            } finally {
                synchronized (this) {
                    if (gen == generation) busy = false;
                }
                Live.set(loading, false);
            }
        });
    }

    /** Access to the network on screen changed: drop what it may not show, and load again when it may. */
    private void applyAccess() {
        boolean now = ActivityAccessRules.allowed(selectedNow, hiddenNow);
        allowed.setValue(now);
        if (now == allowedNow) return;
        allowedNow = now;
        synchronized (this) {
            generation++;
            busy = false;
            if (!now) {
                loaded.clear();
                cursor = null;
                started = false;
                Live.set(items, new ArrayList<>());
                Live.set(hasMore, false);
                Live.set(failed, false);
                Live.set(opened, Collections.emptySet());
            }
        }
        if (now) refresh();
    }

    /** The newest lines and days for what is loaded, with the names and devices known now. */
    private void rebuild() {
        List<EventRecord> visible = new ArrayList<>();
        DeviceStore.Snapshot s = repository.store().getValue();
        Map<String, String> rooms = roomNames(s);
        List<EventRecord> loadedNow = items.getValue() == null ? List.of() : items.getValue();
        for (EventRecord e : loadedNow) if (networkShown(e, s)) visible.add(e);
        java.util.function.Function<EventRecord, ActivityWords.Context> context = e -> contextOf(e, s, rooms);
        List<ActivityFeed.Line> lines = ActivityFeed.buildLines(visible, context, zone);
        lines = ActivityFeed.filter(lines, filter.getValue(), context);
        Live.set(days, ActivityFeed.groupDays(lines, clock.getAsLong(), zone));
    }

    /** Events of a device on a network that hides its activity are left out. */
    private boolean networkShown(EventRecord e, DeviceStore.Snapshot s) {
        if (e.deviceId == null || s == null) return true;
        Device d = s.device(e.deviceId);
        return d == null || d.networkId == null || !hiddenNow.contains(d.networkId);
    }

    private static Map<String, String> roomNames(DeviceStore.Snapshot s) {
        Map<String, String> rooms = new HashMap<>();
        if (s != null) for (Group g : s.groups.values()) if (g.id != null && g.name != null) rooms.put(g.id, g.name);
        return rooms;
    }

    private static ActivityWords.Context contextOf(EventRecord e, DeviceStore.Snapshot s, Map<String, String> rooms) {
        ActivityWords.Context c = new ActivityWords.Context();
        Device d = s == null || e.deviceId == null ? null : s.device(e.deviceId);
        c.deviceName = d == null ? null : d.name;
        c.capabilities = d == null || d.capabilities == null ? List.of() : d.capabilities;
        if (d != null && d.groupIds != null)
            for (String id : d.groupIds) if (rooms.containsKey(id)) { c.room = rooms.get(id); break; }
        c.rooms = rooms;
        return c;
    }

    /** The words for one event, with the names and devices known now. */
    public ActivityWords.Sentence sentence(EventRecord e) {
        DeviceStore.Snapshot s = repository.store().getValue();
        return ActivityWords.describe(e, contextOf(e, s, roomNames(s)));
    }

    /** The "Try again" for a failed line, or null: only for a device the person can control now. */
    public ActivityRetry.Retry retryFor(EventRecord e) {
        DeviceStore.Snapshot s = repository.store().getValue();
        Device d = s == null || e.deviceId == null ? null : s.device(e.deviceId);
        return ActivityRetry.retryFor(e, d == null ? null : d.capabilities);
    }

    /** Sends a command again as a new command (a fresh key, through the normal path). */
    public void send(String deviceId, CommandRequest request) {
        synchronized (sending) {
            if (!sending.add(deviceId)) return;
        }
        io.execute(() -> {
            try {
                CommandRecord r = repository.sendCommand(deviceId, request);
                Live.set(message, new OneShot<>(UiText.res(outcome(r == null ? null : r.status))));
            } catch (NexusException e) {
                Live.set(message, new OneShot<>(Errors.of(e)));
            } finally {
                synchronized (sending) {
                    sending.remove(deviceId);
                }
            }
        });
    }

    private static int outcome(String status) {
        if ("succeeded".equals(status)) return R.string.activity_retry_done;
        // Still on its way, or a hub that did not say.
        if (status == null || "pending".equals(status)) return R.string.activity_sent_again;
        return R.string.activity_retry_failed;
    }

    /** A group's current name for display, or null (it may have been deleted). */
    public String groupName(String groupId) {
        DeviceStore.Snapshot s = repository.store().getValue();
        Group g = s == null || groupId == null ? null : s.groups.get(groupId);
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
