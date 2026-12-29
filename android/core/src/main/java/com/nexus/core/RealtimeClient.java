package com.nexus.core;

import com.google.gson.JsonParseException;
import com.nexus.core.dto.Access;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.Group;
import com.nexus.core.ws.ClientMessage;
import com.nexus.core.ws.Payloads;
import com.nexus.core.ws.ServerMessage;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executor;
import java.util.function.Supplier;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

/**
 * Realtime sync over {@code /api/v1/ws} implementing ADR-0004 exactly:
 * <ol>
 *   <li>connect with {@code Authorization: Bearer} (ADR-0003); back off 0.5 s → 30 s with jitter
 *       between attempts ({@link ReconnectPolicy}), and retry at once on {@link #networkAvailable()}
 *       or on return to the foreground ({@link #setForeground(boolean)});</li>
 *   <li>wait for {@code server:hello};</li>
 *   <li>if its {@code bootId} differs from the last one seen, clear the {@link DeviceStore};</li>
 *   <li>send {@code client:subscribe} (scope all);</li>
 *   <li>then fetch {@code GET /devices?include=state} (and the groups) and merge with the version rule;</li>
 *   <li>a {@code seq} gap, or a bootId change mid-connection, triggers the same resync;</li>
 *   <li>so does {@code access.changed} (ADR-0015).</li>
 * </ol>
 * Unknown message types are ignored. A connection that delivers nothing for 2× {@code heartbeatMs}
 * is treated as dead and replaced; the client sends {@code client:ping} every {@code heartbeatMs} so
 * an idle but healthy connection always has traffic. A 401 on upgrade or close code 4001 moves to
 * {@link ConnectionState#UNAUTHENTICATED} without retrying.
 *
 * <p>Platform connectivity callbacks are only <em>hints</em> (AND-003): when the phone hosts the
 * hotspot with mobile data off, Android reports no default network although the hub is reachable
 * over the tether. So {@link #networkLost()} never parks the client; it probes a live connection
 * and otherwise lets the capped backoff keep retrying. Retries run only while the app is in the
 * foreground: {@code setForeground(false)} cancels any scheduled retry and schedules no new one.
 *
 * <p>Sockets come from the injected {@link WebSocket.Factory} (an {@code OkHttpClient} in production).
 * All timers use the injected {@link Scheduler}; the snapshot is fetched on the injected I/O
 * executor. Listeners are called with the client's lock held and must not block.
 */
public final class RealtimeClient {
    /** Close code for an invalid or revoked session (contracts {@code WS_CLOSE.unauthenticated}). */
    public static final int CLOSE_UNAUTHENTICATED = 4001;
    /** Used until {@code server:hello} announces the real heartbeat. */
    public static final long DEFAULT_HEARTBEAT_MS = 15_000;
    /** After {@link #networkLost()} a live connection must show traffic (the pong) within this. */
    public static final long PROBE_TIMEOUT_MS = 5_000;

    /** Connection and side-channel events. */
    public interface Listener {
        void onConnectionStateChanged(ConnectionState state);

        /** {@code command:result} (e.g. the outcome of a command that returned 202). */
        default void onCommandResult(CommandRecord command) {}

        /**
         * {@code access.changed} (ADR-0015): what this account may see changed. A resnapshot
         * follows; what is no longer visible leaves the store with it.
         */
        default void onAccessChanged(Access access) {}

        /** {@code server:status}. */
        default void onServerStatus(Payloads.Status status) {}

        /**
         * A reconnect is scheduled (ADR-0008 sync status): {@code attempt} is the 1-based number of
         * the attempt that will run after {@code delayMs}.
         */
        default void onRetryScheduled(int attempt, long delayMs) {}

        /** A snapshot was merged: the store is live as of now. */
        default void onSynced() {}

        /**
         * The data was reloaded because the hub restarted (new bootId) or messages were missed (a
         * seq gap); called right after the {@link #onSynced()} of that resync.
         */
        default void onResynced(ResyncReason reason) {}

        /**
         * The hub ended the session (close 4001 or 401). {@code reason} is the hub's close reason
         * (e.g. "session revoked"), or null when it gave none. The state becomes
         * {@link ConnectionState#UNAUTHENTICATED} right after.
         */
        default void onSignedOut(String reason) {}
    }

    /** Why a resync reloaded the data (shown as a short notice, ADR-0008). */
    public enum ResyncReason {
        /** {@code server:hello} (or a message) carried a bootId different from the cached one. */
        HUB_RESTARTED,
        /** A {@code seq} gap on the connection. */
        MISSED_UPDATES
    }

    /** Where the resync snapshot comes from; {@link #of(ApiClient)} in production. */
    public interface SnapshotSource {
        List<Device> devices() throws NexusException;

        List<Group> groups() throws NexusException;

        static SnapshotSource of(ApiClient api) {
            return new SnapshotSource() {
                @Override
                public List<Device> devices() throws NexusException {
                    return api.listDevicesWithState();
                }

                @Override
                public List<Group> groups() throws NexusException {
                    return api.listGroups();
                }
            };
        }
    }

    private final WebSocket.Factory sockets;
    private final String wsUrl;
    private final Supplier<String> token;
    private final SnapshotSource snapshots;
    private final DeviceStore store;
    private final ReconnectPolicy policy;
    private final Scheduler scheduler;
    private final Executor io;
    private final List<Listener> listeners = new CopyOnWriteArrayList<>();

    private final Object lock = new Object();
    private boolean started;
    private boolean foreground = true;
    private ConnectionState state = ConnectionState.OFFLINE;
    private int generation;
    private WebSocket socket;
    private boolean helloReceived;
    private long lastSeq;
    private long heartbeatMs = DEFAULT_HEARTBEAT_MS;
    private String bootId;
    private boolean resyncRunning;
    private boolean resyncAgain;
    /** Set when a resync was caused by a restart or a gap; reported once that resync lands. */
    private ResyncReason pendingReason;
    private Scheduler.Cancellable reconnectTask;
    private Scheduler.Cancellable watchdog;
    private Scheduler.Cancellable pinger;

    public RealtimeClient(
            WebSocket.Factory sockets,
            String wsUrl,
            Supplier<String> token,
            SnapshotSource snapshots,
            DeviceStore store,
            ReconnectPolicy policy,
            Scheduler scheduler,
            Executor io) {
        this.sockets = Objects.requireNonNull(sockets);
        this.wsUrl = Objects.requireNonNull(wsUrl);
        this.token = Objects.requireNonNull(token);
        this.snapshots = Objects.requireNonNull(snapshots);
        this.store = Objects.requireNonNull(store);
        this.policy = Objects.requireNonNull(policy);
        this.scheduler = Objects.requireNonNull(scheduler);
        this.io = Objects.requireNonNull(io);
    }

    /**
     * The production wiring for one hub: the socket comes from {@link ApiClient#webSocketClient()}
     * (no read timeout), the URL and the Bearer token are those of the ApiClient's own hub, and the
     * snapshot is fetched through the same ApiClient.
     */
    public static RealtimeClient forHub(
            ApiClient api, DeviceStore store, ReconnectPolicy policy, Scheduler scheduler, Executor io) {
        return new RealtimeClient(api.webSocketClient(), api.config().wsUrl(), api::ownToken,
                SnapshotSource.of(api), store, policy, scheduler, io);
    }

    // ------------------------------------------------------------------ public API

    public void addListener(Listener l) {
        listeners.add(l);
        l.onConnectionStateChanged(state());
    }

    public void removeListener(Listener l) {
        listeners.remove(l);
    }

    public ConnectionState state() {
        synchronized (lock) {
            return state;
        }
    }

    /** The heartbeat interval announced by the hub's last {@code server:hello} (default before it). */
    public long heartbeatMs() {
        synchronized (lock) {
            return heartbeatMs;
        }
    }

    /** The bootId of the hub this client last synced with, or null. */
    public String bootId() {
        synchronized (lock) {
            return bootId;
        }
    }

    /** Starts connecting (no-op if already started). */
    public void start() {
        synchronized (lock) {
            if (started) return;
            started = true;
            policy.reset();
            connect(ConnectionState.CONNECTING);
        }
    }

    /** Closes the connection and cancels every timer. The store keeps its contents. */
    public void stop() {
        synchronized (lock) {
            started = false;
            pendingReason = null;
            teardown(1000, "client stopped");
            setState(ConnectionState.OFFLINE);
        }
    }

    /**
     * The device gained a network (Android NetworkCallback): if not online, reconnect now instead of
     * waiting out the backoff. When already online, send a ping so a connection that silently died
     * with the old network is detected by the heartbeat watchdog. Ignored in the background.
     */
    public void networkAvailable() {
        synchronized (lock) {
            if (!started || !foreground || state == ConnectionState.UNAUTHENTICATED) return;
            if (state == ConnectionState.ONLINE) {
                send(ClientMessage.ping(null));
                return;
            }
            policy.reset();
            connect(state == ConnectionState.CONNECTING ? ConnectionState.CONNECTING : ConnectionState.RECONNECTING);
        }
    }

    /**
     * The platform lost its default network. This is only a hint (a hub reached over the phone's own
     * hotspot stays reachable): a live connection is probed with a ping and must answer within
     * {@link #PROBE_TIMEOUT_MS}, otherwise the watchdog replaces it; a reconnect already in backoff
     * simply continues. Nothing is torn down and the client never parks.
     */
    public void networkLost() {
        synchronized (lock) {
            if (!started || state == ConnectionState.UNAUTHENTICATED) return;
            if (state == ConnectionState.ONLINE && socket != null) {
                send(ClientMessage.ping(null));
                armWatchdog(generation, Math.min(PROBE_TIMEOUT_MS, 2 * heartbeatMs));
            }
        }
    }

    /**
     * Foreground gate (ForegroundTracker). In the background no retry is ever scheduled: a pending
     * one is cancelled and a dropped connection goes {@link ConnectionState#OFFLINE}; an open socket
     * may live out the background grace period. Back in the foreground, a client that is not online
     * and not mid-handshake reconnects at once with a fresh backoff.
     */
    public void setForeground(boolean inForeground) {
        synchronized (lock) {
            if (foreground == inForeground) return;
            foreground = inForeground;
            if (!started || state == ConnectionState.UNAUTHENTICATED) return;
            if (!inForeground) {
                if (socket == null) {
                    cancel(reconnectTask);
                    reconnectTask = null;
                    setState(ConnectionState.OFFLINE);
                }
                return;
            }
            if (state != ConnectionState.ONLINE && socket == null) {
                policy.reset();
                connect(ConnectionState.RECONNECTING);
            }
        }
    }

    /** True while retries are allowed (see {@link #setForeground(boolean)}). */
    public boolean isForeground() {
        synchronized (lock) {
            return foreground;
        }
    }

    /**
     * "Resync now" (ADR-0008): replace the connection at once with a fresh backoff, which runs the
     * full ADR-0004 sequence again (hello, subscribe, then the snapshot). Starts the client if it
     * was stopped. Does nothing once the session ended ({@link ConnectionState#UNAUTHENTICATED}).
     */
    public void resyncNow() {
        synchronized (lock) {
            if (state == ConnectionState.UNAUTHENTICATED) return;
            if (!started) {
                start();
                return;
            }
            policy.reset();
            connect(state == ConnectionState.CONNECTING ? ConnectionState.CONNECTING : ConnectionState.RECONNECTING);
        }
    }

    // ------------------------------------------------------------------ connection lifecycle

    /** Opens a new socket; every callback of an older socket is ignored from now on. */
    private void connect(ConnectionState connectingState) {
        teardown(1000, "reconnecting");
        String t = token.get();
        if (t == null || t.isEmpty()) {
            unauthenticated(null);
            return;
        }
        setState(connectingState);
        int gen = generation;
        Request request = new Request.Builder().url(wsUrl).header("Authorization", "Bearer " + t).build();
        socket = sockets.newWebSocket(request, new SocketListener(gen));
        armWatchdog(gen, 2 * DEFAULT_HEARTBEAT_MS); // hello must arrive in time too
    }

    /** Invalidates the current socket and timers (bumps the generation). */
    private void teardown(int code, String reason) {
        generation++;
        cancel(reconnectTask);
        cancel(watchdog);
        cancel(pinger);
        reconnectTask = watchdog = pinger = null;
        if (socket != null) {
            WebSocket s = socket;
            socket = null;
            if (!s.close(code, reason)) s.cancel();
        }
        helloReceived = false;
        lastSeq = 0;
        resyncAgain = false;
    }

    private void connectionLost() {
        teardown(1001, "connection lost");
        if (!started) return;
        if (!foreground) {
            setState(ConnectionState.OFFLINE); // background: no retries until the app returns
            return;
        }
        setState(ConnectionState.RECONNECTING);
        long delay = policy.nextDelayMs();
        for (Listener l : listeners) l.onRetryScheduled(policy.attempts(), delay);
        int gen = generation;
        reconnectTask = scheduler.schedule(() -> {
            synchronized (lock) {
                if (gen != generation || !started || state != ConnectionState.RECONNECTING) return;
                connect(ConnectionState.RECONNECTING);
            }
        }, delay);
    }

    private void unauthenticated(String reason) {
        teardown(1000, "unauthenticated");
        pendingReason = null;
        if (state != ConnectionState.UNAUTHENTICATED) for (Listener l : listeners) l.onSignedOut(reason);
        setState(ConnectionState.UNAUTHENTICATED);
    }

    private void armWatchdog(int gen, long timeoutMs) {
        cancel(watchdog);
        watchdog = scheduler.schedule(() -> {
            synchronized (lock) {
                if (gen == generation) connectionLost();
            }
        }, timeoutMs);
    }

    private void schedulePing(int gen) {
        cancel(pinger);
        pinger = scheduler.schedule(() -> {
            synchronized (lock) {
                if (gen != generation) return;
                send(ClientMessage.ping(null));
                schedulePing(gen);
            }
        }, heartbeatMs);
    }

    // ------------------------------------------------------------------ messages

    private void onText(int gen, String text) {
        synchronized (lock) {
            if (gen != generation) return;
            ServerMessage msg;
            try {
                msg = Json.gson().fromJson(text, ServerMessage.class);
            } catch (JsonParseException e) {
                return; // not JSON we understand: ignore, like an unknown type
            }
            if (msg == null || msg.type == null) return;
            armWatchdog(gen, 2 * heartbeatMs); // any traffic proves the connection is alive

            if (!helloReceived) {
                if (ServerMessage.HELLO.equals(msg.type)) onHello(gen, msg);
                return; // ADR-0004 step 2: nothing counts before hello
            }

            boolean resync = msg.seq != lastSeq + 1; // gap (or reordering) on this connection
            if (resync && pendingReason == null) pendingReason = ResyncReason.MISSED_UPDATES;
            lastSeq = Math.max(lastSeq, msg.seq);
            if (msg.bootId != null && !msg.bootId.equals(bootId)) {
                bootId = msg.bootId;
                store.clear();
                resync = true;
                pendingReason = ResyncReason.HUB_RESTARTED;
            }
            dispatch(msg);
            if (resync || ServerMessage.ACCESS_CHANGED.equals(msg.type)) resync(gen);
        }
    }

    private void onHello(int gen, ServerMessage msg) {
        Payloads.Hello hello = msg.dataAs(Payloads.Hello.class);
        if (hello != null && hello.heartbeatMs > 0) heartbeatMs = hello.heartbeatMs;
        helloReceived = true;
        lastSeq = msg.seq;
        if (bootId != null && !bootId.equals(msg.bootId)) {
            store.clear(); // step 3
            pendingReason = ResyncReason.HUB_RESTARTED;
        }
        bootId = msg.bootId;
        armWatchdog(gen, 2 * heartbeatMs);
        schedulePing(gen);
        send(ClientMessage.subscribeAll()); // step 4: subscribe BEFORE the snapshot
        resync(gen); // step 5
    }

    private void dispatch(ServerMessage msg) {
        Class<?> payload = ServerMessage.payloadClass(msg.type);
        if (payload == null) return; // forward compatibility: unknown types are ignored
        try {
            switch (msg.type) {
                case ServerMessage.DEVICE_UPDATED -> {
                    Payloads.DeviceUpdated p = msg.dataAs(Payloads.DeviceUpdated.class);
                    if (p != null) store.applyState(p.state);
                }
                case ServerMessage.DEVICE_STATUS -> {
                    Payloads.DeviceStatus p = msg.dataAs(Payloads.DeviceStatus.class);
                    if (p != null) store.applyStatus(p.deviceId, p.status, p.version);
                }
                case ServerMessage.DEVICE_CREATED, ServerMessage.DEVICE_CHANGED -> {
                    Payloads.DeviceEnvelope p = msg.dataAs(Payloads.DeviceEnvelope.class);
                    if (p != null) store.applyDevice(p.device);
                }
                case ServerMessage.DEVICE_DELETED -> {
                    Payloads.DeviceDeleted p = msg.dataAs(Payloads.DeviceDeleted.class);
                    if (p != null) store.removeDevice(p.deviceId);
                }
                case ServerMessage.GROUP_CHANGED -> {
                    Payloads.GroupChanged p = msg.dataAs(Payloads.GroupChanged.class);
                    if (p != null) store.applyGroupChange(p.groupId, p.group, p.deleted);
                }
                case ServerMessage.COMMAND_RESULT -> {
                    Payloads.CommandResult p = msg.dataAs(Payloads.CommandResult.class);
                    if (p != null && p.command != null) for (Listener l : listeners) l.onCommandResult(p.command);
                }
                case ServerMessage.ACCESS_CHANGED -> {
                    Payloads.AccessChanged p = msg.dataAs(Payloads.AccessChanged.class);
                    if (p != null && p.access != null) for (Listener l : listeners) l.onAccessChanged(p.access);
                }
                case ServerMessage.STATUS -> {
                    Payloads.Status p = msg.dataAs(Payloads.Status.class);
                    if (p != null) for (Listener l : listeners) l.onServerStatus(p);
                }
                default -> { /* hello (duplicate) and pong need no action */ }
            }
        } catch (JsonParseException ignored) {
            // A known type with a payload this client cannot read; the next resync repairs the store.
        }
    }

    /** Fetches and merges the snapshot on the I/O executor; concurrent requests are coalesced. */
    private void resync(int gen) {
        if (resyncRunning) {
            resyncAgain = true;
            return;
        }
        resyncRunning = true;
        long marker = store.snapshotMarker();
        io.execute(() -> runResync(gen, marker));
    }

    private void runResync(int gen, long marker) {
        List<Device> devices;
        List<Group> groups;
        NexusException failure = null;
        try {
            devices = snapshots.devices();
            groups = snapshots.groups();
        } catch (NexusException e) {
            devices = null;
            groups = null;
            failure = e;
        }
        synchronized (lock) {
            resyncRunning = false;
            if (gen != generation) {
                // Stale result from a replaced connection; run a resync the new one asked for meanwhile.
                if (resyncAgain && helloReceived) {
                    resyncAgain = false;
                    resync(generation);
                }
                return;
            }
            if (failure != null) {
                if (failure instanceof NexusApiException api && api.isUnauthenticated()) unauthenticated(api.getMessage());
                else connectionLost();
                return;
            }
            store.applySnapshot(devices, marker);
            store.replaceGroups(groups);
            policy.reset(); // a full resync is the success that resets the backoff
            setState(ConnectionState.ONLINE);
            for (Listener l : listeners) l.onSynced();
            ResyncReason reason = pendingReason;
            pendingReason = null;
            if (reason != null) for (Listener l : listeners) l.onResynced(reason);
            if (resyncAgain) {
                resyncAgain = false;
                resync(gen);
            }
        }
    }

    private void send(ClientMessage message) {
        if (socket != null) socket.send(Json.gson().toJson(message));
    }

    private void setState(ConnectionState next) {
        if (state == next) return;
        state = next;
        for (Listener l : listeners) l.onConnectionStateChanged(next);
    }

    private static void cancel(Scheduler.Cancellable c) {
        if (c != null) c.cancel();
    }

    private final class SocketListener extends WebSocketListener {
        private final int gen;

        SocketListener(int gen) {
            this.gen = gen;
        }

        @Override
        public void onMessage(WebSocket webSocket, String text) {
            onText(gen, text);
        }

        @Override
        public void onClosing(WebSocket webSocket, int code, String reason) {
            webSocket.close(1000, null);
            onClose(code, reason);
        }

        @Override
        public void onClosed(WebSocket webSocket, int code, String reason) {
            onClose(code, reason);
        }

        private void onClose(int code, String reason) {
            synchronized (lock) {
                if (gen != generation) return;
                if (code == CLOSE_UNAUTHENTICATED) unauthenticated(reason == null || reason.isBlank() ? null : reason);
                else connectionLost();
            }
        }

        @Override
        public void onFailure(WebSocket webSocket, Throwable t, Response response) {
            synchronized (lock) {
                if (gen != generation) return;
                if (response != null && response.code() == 401) unauthenticated(null);
                else connectionLost();
            }
        }
    }
}
