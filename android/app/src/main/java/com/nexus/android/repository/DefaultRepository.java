package com.nexus.android.repository;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import com.nexus.core.dto.UdpDeviceCredentials;
import com.nexus.core.dto.ServerUdpInfo;
import com.nexus.core.dto.GoogleAccountStatus;
import com.nexus.core.dto.GoogleSignInResponse;
import com.nexus.core.dto.GoogleSignupOffer;
import com.nexus.core.dto.Access;
import com.nexus.core.AccountUrl;
import com.nexus.core.ApiClient;
import com.nexus.core.dto.AccountLink;
import com.nexus.core.dto.AccountTokenInfo;
import com.nexus.core.dto.UserList;
import com.nexus.core.ConnectionState;
import com.nexus.core.DeviceStore;
import com.nexus.core.NexusApiException;
import com.nexus.core.NexusException;
import com.nexus.core.RealtimeClient;
import com.nexus.core.ReconnectPolicy;
import com.nexus.core.Scheduler;
import com.nexus.core.ServerConfig;
import com.nexus.core.SyncMonitor;
import com.nexus.core.SyncStatus;
import com.nexus.core.dto.ApproveCandidateRequest;
import com.nexus.core.dto.CandidateListResponse;
import com.nexus.core.dto.CommandPage;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.CommandRequest;
import com.nexus.core.dto.CreateDeviceRequest;
import com.nexus.core.dto.CreateGroupRequest;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.DiscoveryCandidate;
import com.nexus.core.dto.EventPage;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.GroupCommandResponse;
import com.nexus.core.dto.GroupMembershipChange;
import com.nexus.core.dto.MovedDevice;
import com.nexus.core.dto.CreateNetworkResponse;
import com.nexus.core.dto.HubCode;
import com.nexus.core.dto.IssuedHubCode;
import com.nexus.core.dto.IssuedJoinCode;
import com.nexus.core.dto.JoinCode;
import com.nexus.core.dto.JoinPreview;
import com.nexus.core.dto.MyNetwork;
import com.nexus.core.dto.NetworkMember;
import com.nexus.core.dto.NetworkMembership;
import com.nexus.core.dto.UserGroup;
import com.nexus.core.dto.HealthResponse;
import com.nexus.core.dto.LoginRequest;
import com.nexus.core.dto.LoginResponse;
import com.nexus.core.dto.MeResponse;
import com.nexus.core.dto.ScanRequest;
import com.nexus.core.dto.ServerInfo;
import com.nexus.core.dto.SessionSummary;
import com.nexus.core.dto.SetGroupMembersRequest;
import com.nexus.core.dto.SimulatorProfile;
import com.nexus.core.dto.SetupStatus;
import com.nexus.core.dto.SimulatorProfileList;
import com.nexus.core.dto.UpdateDeviceRequest;
import com.nexus.core.dto.UpdateGroupRequest;
import com.nexus.core.dto.User;
import com.nexus.core.present.MembershipMove;
import com.nexus.core.ws.Payloads;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executor;
import java.util.function.Consumer;
import java.util.function.LongSupplier;
import okhttp3.OkHttpClient;

/**
 * Production {@link NexusRepository}: {@link ApiClient} + {@link RealtimeClient} + {@link DeviceStore}.
 * Session tokens are scoped per hub (AND-003): the clients for a hub read only that hub's token,
 * so switching A → B → A never sends A's token to B.
 */
public final class DefaultRepository implements NexusRepository {
    private static final int EVENT_PAGE = 50;
    private static final int HISTORY_PAGE = 50;

    private final ServerPrefs prefs;
    private final TokenStore tokens;
    private final Scheduler scheduler;
    private final Executor realtimeIo;
    private final OkHttpClient baseHttp = ApiClient.defaultHttpClient();
    private final DeviceStore store = new DeviceStore();
    private final MutableLiveData<DeviceStore.Snapshot> storeLive = new MutableLiveData<>();
    private final MutableLiveData<ConnectionState> connectionLive = new MutableLiveData<>(ConnectionState.OFFLINE);
    private final MutableLiveData<Payloads.Status> serverStatusLive = new MutableLiveData<>();
    private final MutableLiveData<SyncStatus> syncLive = new MutableLiveData<>(SyncStatus.offline());
    private final MutableLiveData<User> userLive = new MutableLiveData<>();
    private final MutableLiveData<Access> accessLive = new MutableLiveData<>();
    private final MutableLiveData<GoogleAccountStatus> googleLive = new MutableLiveData<>();
    /** The sync indicator's state machine; follows whichever realtime client is current. */
    private final SyncMonitor sync;
    /** Why the hub last ended the session (4001 reason or 401 message). */
    private volatile String signOutReason;

    private final MutableLiveData<String> selectedLive = new MutableLiveData<>();
    private final MutableLiveData<Set<String>> activityHiddenLive = new MutableLiveData<>(Collections.emptySet());
    /**
     * Guards the network selection. Never taken while holding the store's lock, and nothing under it
     * takes this object's monitor.
     */
    private final Object selection = new Object();
    /** Read by the store listener, so a plain volatile. */
    private volatile String selected;
    private volatile String accountId;
    private volatile String accountHub;
    private Set<String> memberOf = new HashSet<>();
    private Set<String> administered = new HashSet<>();
    private final List<Consumer<CommandRecord>> commandListeners = new CopyOnWriteArrayList<>();
    private final SecureRandom random = new SecureRandom();

    /** Tokens read from the store, by hub key (a null value caches "none"). */
    private final Map<String, String> tokenCache = new HashMap<>();
    private ServerConfig config;
    private ApiClient api;
    private RealtimeClient realtime;
    private boolean foreground = true;

    /**
     * @param clock wall-clock milliseconds, for the sync indicator's "synced HH:MM:SS", countdown and
     *     stale marking (ADR-0008); timers run on {@code scheduler}.
     */
    public DefaultRepository(ServerPrefs prefs, TokenStore tokens, Scheduler scheduler, Executor realtimeIo, LongSupplier clock) {
        this(prefs, tokens, scheduler, realtimeIo, clock, null);
    }

    /** @param onlineHub the hub this build opens to until the person chooses one; may be null. */
    public DefaultRepository(ServerPrefs prefs, TokenStore tokens, Scheduler scheduler, Executor realtimeIo, LongSupplier clock,
            ServerConfig onlineHub) {
        this.prefs = prefs;
        this.tokens = tokens;
        this.scheduler = scheduler;
        this.realtimeIo = realtimeIo;
        this.sync = new SyncMonitor(scheduler, clock, s -> Live.set(syncLive, s));
        this.config = prefs.load();
        tokens.migrateLegacy(config == null ? null : config.hubKey());
        if (config == null) config = onlineHub; // not saved: a hub the person chooses always wins
        store.addListener(s -> Live.set(storeLive, s.only(selected)));
    }

    /** The token of {@code hub} only; the {@link com.nexus.core.TokenSource} of every client. */
    private String tokenFor(ServerConfig hub) {
        if (hub == null) return null;
        String key = hub.hubKey();
        synchronized (tokenCache) {
            if (!tokenCache.containsKey(key)) tokenCache.put(key, tokens.load(key));
            return tokenCache.get(key);
        }
    }

    private void storeToken(ServerConfig hub, String token) {
        synchronized (tokenCache) {
            if (token == null) tokens.clear(hub.hubKey());
            else tokens.save(hub.hubKey(), token);
            tokenCache.put(hub.hubKey(), token);
        }
    }

    // ------------------------------------------------------------------ server

    @Override
    public synchronized ServerConfig server() {
        return config;
    }

    @Override
    public HealthResponse testConnection(ServerConfig candidate) throws NexusException {
        return new ApiClient(candidate, hub -> null, baseHttp).health(); // never sends a token
    }

    @Override
    public synchronized void saveServer(ServerConfig next) {
        if (next.equals(config)) return;
        if (realtime != null) realtime.stop();
        api = null;
        realtime = null;
        store.clear(); // the cache belongs to the old hub; its token stays under the old hub's key
        config = next;
        prefs.save(next);
        Live.set(connectionLive, ConnectionState.OFFLINE);
        Live.set(serverStatusLive, null);
        forgetAccount();
        signOutReason = null;
        sync.reset();
    }

    private synchronized ApiClient api() {
        if (config == null) throw new IllegalStateException("no server configured");
        if (api == null) api = new ApiClient(config, this::tokenFor, baseHttp);
        return api;
    }

    private synchronized RealtimeClient realtime() {
        if (realtime == null) {
            RealtimeClient rt = RealtimeClient.forHub(api(), store, new ReconnectPolicy(random::nextDouble), scheduler, realtimeIo);
            rt.setForeground(foreground);
            realtime = rt;
            rt.addListener(new RealtimeClient.Listener() {
                @Override
                public void onConnectionStateChanged(ConnectionState state) {
                    Live.set(connectionLive, state);
                    if (state != ConnectionState.ONLINE) Live.set(serverStatusLive, null);
                }

                @Override
                public void onCommandResult(CommandRecord command) {
                    for (Consumer<CommandRecord> l : commandListeners) l.accept(command);
                }

                @Override
                public void onServerStatus(Payloads.Status status) {
                    Live.set(serverStatusLive, status);
                }

                @Override
                public void onSignedOut(String reason) {
                    signOutReason = reason;
                }

                @Override
                public void onAccessChanged(Access access) {
                    applyAccess(access);
                    refreshActivityAccessQuietly();
                }

                /** Access or role may have changed while disconnected (there is no message for that). */
                @Override
                public void onSynced() {
                    refreshMeQuietly();
                }
            });
            rt.addListener(sync);
        }
        return realtime;
    }

    // ------------------------------------------------------------------ session

    @Override
    public synchronized boolean isLoggedIn() {
        return config != null && tokenFor(config) != null;
    }

    @Override
    public boolean hasSession(ServerConfig hub) {
        return tokenFor(hub) != null;
    }

    @Override
    public void login(String username, String password) throws NexusException {
        ApiClient a = api();
        signedIn(a, a.login(LoginRequest.android(username, password)));
    }

    /** Keeps a new session: the token under the hub that issued it, even if the user switched meanwhile. */
    private void signedIn(ApiClient a, LoginResponse r) throws NexusException {
        if (r == null || r.token == null || r.token.isEmpty()) {
            throw new NexusApiException(0, NexusApiException.INVALID_RESPONSE, "The server did not return a session token", null);
        }
        synchronized (this) {
            // A join link can switch accounts while signed in: drop the previous account's live data.
            if (realtime != null) realtime.stop();
            store.clear();
        }
        storeToken(a.config(), r.token);
        signOutReason = null;
        forgetAccount();
        Live.set(userLive, r.user);
        Live.set(connectionLive, ConnectionState.OFFLINE);
    }

    @Override
    public void logout() {
        ApiClient a;
        synchronized (this) {
            a = config == null || tokenFor(config) == null ? null : api();
        }
        if (a != null) {
            try {
                a.logout();
            } catch (NexusException ignored) {
                // Offline or already revoked: forgetting the token locally is what matters.
            }
        }
        clearSession();
    }

    @Override
    public synchronized void clearSession() {
        if (realtime != null) realtime.stop();
        if (config != null) storeToken(config, null);
        store.clear();
        forgetAccount();
        Live.set(connectionLive, ConnectionState.OFFLINE);
        sync.reset();
    }

    @Override
    public String signOutReason() {
        return signOutReason;
    }

    // ------------------------------------------------------------------ accounts (ADR-0008)

    @Override
    public SetupStatus setupStatus() throws NexusException {
        return api().setupStatus();
    }

    @Override
    public void completeSetup(String username, String password, String setupCode) throws NexusException {
        ApiClient a = api();
        signedIn(a, a.completeSetup(username, password, setupCode));
    }

    @Override
    public String googleNonce() throws NexusException {
        return api().googleNonce();
    }

    @Override
    public GoogleSignupOffer googleSignIn(String idToken, String nonce) throws NexusException {
        ApiClient a = api();
        GoogleSignInResponse r = a.googleSignIn(idToken, nonce);
        if (r != null && r.signup != null) return r.signup;
        signedIn(a, r);
        return null;
    }

    @Override
    public void googleSignUp(String ticket, String username, String password) throws NexusException {
        ApiClient a = api();
        signedIn(a, a.googleSignUp(ticket, username, password));
    }

    @Override
    public void forgotPassword(String identifier) throws NexusException {
        api().forgotPassword(identifier);
    }

    @Override
    public void verifyEmail(String token) throws NexusException {
        api().verifyEmail(token);
        refreshMeQuietly(); // the banner goes, if it was this account's address
    }

    @Override
    public void resendVerification() throws NexusException {
        guard(() -> {
            api().resendVerification();
            return null;
        });
    }

    @Override
    public void setEmail(String email, String currentPassword) throws NexusException {
        guard(() -> {
            api().setEmail(email, currentPassword);
            return null;
        });
        refreshMeQuietly();
    }

    @Override
    public void deleteAccount(String currentPassword, String idToken) throws NexusException {
        RealtimeClient open;
        synchronized (this) {
            open = realtime;
        }
        // The hub closes the socket as it deletes: stop first, so that is not read as being signed out.
        if (open != null) open.stop();
        try {
            guard(() -> {
                api().deleteAccount(currentPassword, idToken);
                return null;
            });
        } catch (NexusException e) {
            boolean ended = e instanceof NexusApiException api && api.isUnauthenticated();
            if (open != null && !ended && isLoggedIn()) startRealtime();
            throw e;
        }
        clearSession();
    }

    @Override
    public AccountTokenInfo accountLinkInfo(AccountUrl.Kind kind, String token) throws NexusException {
        return kind == AccountUrl.Kind.JOIN ? api().joinInfo(token) : api().resetInfo(token);
    }

    @Override
    public void join(String token, String password) throws NexusException {
        ApiClient a = api();
        signedIn(a, a.join(token, password));
    }

    @Override
    public void joinWithGoogle(String token, String idToken) throws NexusException {
        ApiClient a = api();
        signedIn(a, a.joinWithGoogle(token, idToken));
    }

    @Override
    public void completePasswordReset(String token, String password) throws NexusException {
        api().completeReset(token, password);
    }

    @Override
    public LiveData<User> user() {
        return userLive;
    }

    @Override
    public User refreshMe() throws NexusException {
        ApiClient a = api();
        String asked = tokenFor(a.config());
        MeResponse me = guard(a::me);
        User u = me == null ? null : me.user;
        synchronized (this) {
            // Signed out, or another account or hub since: this answer is about a session that is gone.
            if (!a.config().equals(config) || !Objects.equals(asked, tokenFor(config))) return u;
            if (u != null) {
                accountHub = config.hubKey();
                accountId = u.id;
            }
            applyAccess(me == null ? null : me.access); // before the user: the role is read together with it
            Live.set(userLive, u);
            Live.set(googleLive, me == null ? null : me.google);
        }
        refreshActivityAccessQuietly();
        return u;
    }

    /** Reads which networks hide their activity from this account; a failure keeps the last answer. */
    private void refreshActivityAccessQuietly() {
        realtimeIo.execute(() -> {
            try {
                if (!isLoggedIn()) return;
                ApiClient a = api();
                String asked = tokenFor(a.config());
                Set<String> hidden = new HashSet<>();
                for (MyNetwork n : guard(a::listNetworks)) if (Boolean.FALSE.equals(n.canSeeActivity)) hidden.add(n.id);
                synchronized (this) {
                    // As in refreshMe: an answer about a session that is gone says nothing about this one.
                    if (!a.config().equals(config) || !Objects.equals(asked, tokenFor(config))) return;
                    Live.set(activityHiddenLive, Collections.unmodifiableSet(hidden));
                }
            } catch (NexusException ignored) {
                // The next access change or resync asks again.
            }
        });
    }

    private void forgetAccount() {
        synchronized (selection) {
            accountId = null;
            accountHub = null;
            memberOf = new HashSet<>();
            administered = new HashSet<>();
            show(null);
        }
        Live.set(userLive, null);
        Live.set(accessLive, null);
        Live.set(googleLive, null);
        Live.set(activityHiddenLive, Collections.emptySet());
    }

    /** {@code GET /auth/me} off the caller's thread; a failure here is not the user's problem. */
    private void refreshMeQuietly() {
        realtimeIo.execute(() -> {
            try {
                if (isLoggedIn()) refreshMe();
            } catch (NexusException ignored) {
                // The next resync asks again.
            }
        });
    }

    @Override
    public void changePassword(String currentPassword, String newPassword) throws NexusException {
        guard(() -> {
            api().changePassword(currentPassword, newPassword);
            return null;
        });
    }

    @Override
    public List<SessionSummary> sessions() throws NexusException {
        return guard(() -> api().listSessions());
    }

    @Override
    public void revokeSession(String sessionId) throws NexusException {
        guard(() -> {
            api().revokeSession(sessionId);
            return null;
        });
    }

    @Override
    public int revokeOtherSessions() throws NexusException {
        return guard(() -> api().revokeOtherSessions());
    }

    @Override
    public UserList userList() throws NexusException {
        return guard(() -> api().userList());
    }

    @Override
    public User inviteUser(String username, String email, String role) throws NexusException {
        String network;
        synchronized (selection) {
            // The person joins the chosen network if this account administers it; else the hub decides.
            network = selected != null && administered.contains(selected) ? selected : null;
        }
        return guard(() -> api().inviteUser(username, email, role, network));
    }

    @Override
    public User resendInvitation(String userId) throws NexusException {
        return guard(() -> api().resendInvitation(userId));
    }

    @Override
    public void revokeInvitation(String userId) throws NexusException {
        guard(() -> {
            api().revokeInvitation(userId);
            return null;
        });
    }

    @Override
    public User disableUser(String userId) throws NexusException {
        return guard(() -> api().disableUser(userId));
    }

    @Override
    public User enableUser(String userId) throws NexusException {
        return guard(() -> api().enableUser(userId));
    }

    @Override
    public AccountLink sendPasswordReset(String userId) throws NexusException {
        return guard(() -> api().sendPasswordReset(userId));
    }

    @Override
    public User setUserRole(String userId, String role) throws NexusException {
        return guard(() -> api().updateUserRole(userId, role));
    }

    @Override
    public void deleteUser(String userId) throws NexusException {
        guard(() -> {
            api().deleteUser(userId);
            return null;
        });
    }

    @Override
    public void resetUserPassword(String userId, String newPassword) throws NexusException {
        guard(() -> {
            api().resetUserPassword(userId, newPassword);
            return null;
        });
    }

    @Override
    public User setUserEmail(String userId, String email) throws NexusException {
        return guard(() -> api().updateUserEmail(userId, email));
    }

    // ------------------------------------------------------------------ access, Google link (ADR-0015, ADR-0014)

    @Override
    public LiveData<Access> access() {
        return accessLive;
    }

    @Override
    public LiveData<GoogleAccountStatus> google() {
        return googleLive;
    }

    @Override
    public void linkGoogle(String idToken, String currentPassword) throws NexusException {
        guard(() -> {
            api().linkGoogle(idToken, currentPassword);
            return null;
        });
        refreshMe();
    }

    @Override
    public void unlinkGoogle() throws NexusException {
        guard(() -> {
            api().unlinkGoogle();
            return null;
        });
        refreshMe();
    }

    // ------------------------------------------------------------------ networks (ADR-0016)

    /**
     * Takes in the memberships: what was left goes from memory and disk at once, then the choice is
     * the remembered network, the current one, the first active one or the first.
     */
    private void applyAccess(Access access) {
        synchronized (selection) {
            if (access == null || access.networks == null) {
                show(null);
            } else {
                Set<String> ids = new HashSet<>();
                Set<String> admin = new HashSet<>();
                String active = null;
                String first = null;
                for (NetworkMembership m : access.networks) {
                    ids.add(m.id);
                    if (first == null) first = m.id;
                    if ("active".equals(m.status)) {
                        if (active == null) active = m.id;
                        if ("admin".equals(m.role)) admin.add(m.id);
                    }
                }
                for (String left : memberOf) if (!ids.contains(left)) store.removeNetwork(left);
                memberOf = ids;
                administered = admin;
                String saved = null;
                if (accountId != null) {
                    prefs.retainNetworks(accountHub, accountId, ids);
                    saved = prefs.selectedNetwork(accountHub, accountId);
                }
                String next = saved != null && ids.contains(saved) ? saved
                        : selected != null && ids.contains(selected) ? selected
                        : active != null ? active : first;
                if (next != null && accountId != null) prefs.selectNetwork(accountHub, accountId, next);
                show(next);
            }
        }
        Live.set(accessLive, access);
    }

    /** Under {@link #selection}. */
    private void show(String networkId) {
        boolean changed = !Objects.equals(selected, networkId);
        selected = networkId;
        Live.set(selectedLive, networkId);
        if (changed) store.republish();
    }

    @Override
    public LiveData<Set<String>> hiddenActivityNetworks() {
        return activityHiddenLive;
    }

    @Override
    public LiveData<String> selectedNetwork() {
        return selectedLive;
    }

    @Override
    public void selectNetwork(String networkId) {
        synchronized (selection) {
            if (networkId == null || !memberOf.contains(networkId)) return;
            if (accountId != null) prefs.selectNetwork(accountHub, accountId, networkId);
            show(networkId);
        }
    }

    @Override
    public List<String> pendingAdmins(String networkId) {
        synchronized (selection) {
            return accountId == null || networkId == null
                    ? new ArrayList<>() : prefs.pendingAdmins(accountHub, accountId, networkId);
        }
    }

    @Override
    public void signup(String username, String password, String email) throws NexusException {
        ApiClient a = api();
        signedIn(a, a.signup(username, password, email));
    }

    @Override
    public JoinPreview previewJoinCode(String code) throws NexusException {
        return guard(() -> api().previewJoinCode(code));
    }

    @Override
    public NetworkMembership joinNetwork(String code, List<String> admins) throws NexusException {
        NetworkMembership joined = guard(() -> api().joinNetwork(code));
        refreshQuietlyAfterNetworkChange();
        synchronized (selection) {
            if (accountId != null && "pending".equals(joined.status) && admins != null) {
                prefs.setPendingAdmins(accountHub, accountId, joined.id, admins);
            }
        }
        selectNetwork(joined.id);
        return joined;
    }

    @Override
    public CreateNetworkResponse createNetwork(String name, String hubCode) throws NexusException {
        CreateNetworkResponse made = guard(() -> api().createNetwork(name, hubCode));
        refreshQuietlyAfterNetworkChange();
        if (made != null && made.network != null) selectNetwork(made.network.id);
        return made;
    }

    /** The change is made; the screens must not report it as failed if reading it back is not possible. */
    private void refreshQuietlyAfterNetworkChange() {
        try {
            refreshMe();
        } catch (NexusException ignored) {
            // access.changed or the next resync brings the new memberships.
        }
    }

    @Override
    public List<MyNetwork> networks() throws NexusException {
        return guard(() -> api().listNetworks());
    }

    @Override
    public void renameNetwork(String networkId, String name) throws NexusException {
        managing(() -> api().updateNetwork(networkId, name, null));
        refreshQuietlyAfterNetworkChange();
    }

    @Override
    public void setApproveJoins(String networkId, boolean approve) throws NexusException {
        managing(() -> api().updateNetwork(networkId, null, approve));
    }

    @Override
    public void deleteNetwork(String networkId, String typedName) throws NexusException {
        managing(() -> {
            api().deleteNetwork(networkId, typedName);
            return null;
        });
        refreshQuietlyAfterNetworkChange();
    }

    @Override
    public void leaveNetwork(String networkId) throws NexusException {
        String me = accountId;
        if (me == null) me = refreshMe().id;
        String mine = me;
        managing(() -> {
            api().removeNetworkMember(networkId, mine);
            return null;
        });
        refreshQuietlyAfterNetworkChange();
    }

    @Override
    public List<NetworkMember> networkMembers(String networkId) throws NexusException {
        return guard(() -> api().listNetworkMembers(networkId));
    }

    @Override
    public void setMemberRole(String networkId, String userId, String role) throws NexusException {
        managing(() -> api().updateNetworkMember(networkId, userId, role, null));
        if (userId.equals(accountId)) refreshQuietlyAfterNetworkChange();
    }

    @Override
    public void approveMember(String networkId, String userId) throws NexusException {
        managing(() -> api().updateNetworkMember(networkId, userId, null, "active"));
    }

    @Override
    public void removeMember(String networkId, String userId) throws NexusException {
        managing(() -> {
            api().removeNetworkMember(networkId, userId);
            return null;
        });
    }

    @Override
    public JoinCode joinCode(String networkId) throws NexusException {
        return guard(() -> api().joinCode(networkId));
    }

    @Override
    public IssuedJoinCode makeJoinCode(String networkId) throws NexusException {
        return managing(() -> api().createJoinCode(networkId));
    }

    @Override
    public void revokeJoinCode(String networkId) throws NexusException {
        managing(() -> {
            api().revokeJoinCode(networkId);
            return null;
        });
    }

    @Override
    public List<HubCode> hubCodes() throws NexusException {
        return guard(() -> api().listHubCodes());
    }

    @Override
    public IssuedHubCode makeHubCode() throws NexusException {
        return managing(() -> api().createHubCode());
    }

    @Override
    public void revokeHubCode(String id) throws NexusException {
        managing(() -> {
            api().revokeHubCode(id);
            return null;
        });
    }

    // ------------------------------------------------------------------ user groups

    @Override
    public List<UserGroup> userGroups() throws NexusException {
        List<UserGroup> mine = new ArrayList<>();
        String network = selected;
        for (UserGroup g : managing(() -> api().listUserGroups())) {
            if (g.networkId == null || network == null || g.networkId.equals(network)) mine.add(g);
        }
        return mine;
    }

    @Override
    public UserGroup createUserGroup(String name, String description) throws NexusException {
        String network = selected;
        return managing(() -> api().createUserGroup(name, description, network));
    }

    @Override
    public UserGroup updateUserGroup(String id, String name, String description) throws NexusException {
        return managing(() -> api().updateUserGroup(id, name, description));
    }

    @Override
    public void deleteUserGroup(String id) throws NexusException {
        managing(() -> {
            api().deleteUserGroup(id);
            return null;
        });
    }

    @Override
    public UserGroup setUserGroupMembers(String id, List<String> userIds) throws NexusException {
        return managing(() -> api().setUserGroupMembers(id, userIds));
    }

    @Override
    public UserGroup setUserGroupGrants(String id, List<String> deviceGroupIds) throws NexusException {
        return managing(() -> api().setUserGroupGrants(id, deviceGroupIds));
    }

    // ------------------------------------------------------------------ UDP devices

    @Override
    public ServerUdpInfo udpInfo() throws NexusException {
        ServerInfo info = guard(() -> api().serverInfo());
        return info == null ? null : info.udp;
    }

    @Override
    public UdpDeviceCredentials provisionUdpDevice(String name, String type, String via) throws NexusException {
        String network = selected;
        UdpDeviceCredentials c = managing(() -> api().provisionUdpDevice(name, type, via, network));
        if (c != null && c.device != null) store.applyDevice(c.device);
        return c;
    }

    @Override
    public UdpDeviceCredentials rotateUdpKey(String deviceId) throws NexusException {
        UdpDeviceCredentials c = managing(() -> api().rotateUdpDeviceKey(deviceId));
        if (c != null && c.device != null) store.applyDevice(c.device);
        return c;
    }

    @Override
    public void revokeUdpKey(String deviceId) throws NexusException {
        managing(() -> {
            api().revokeUdpDeviceKey(deviceId);
            return null;
        });
    }

    // ------------------------------------------------------------------ live data

    @Override
    public LiveData<DeviceStore.Snapshot> store() {
        return storeLive;
    }

    @Override
    public LiveData<ConnectionState> connection() {
        return connectionLive;
    }

    @Override
    public LiveData<SyncStatus> sync() {
        return syncLive;
    }

    @Override
    public LiveData<Payloads.Status> serverStatus() {
        return serverStatusLive;
    }

    @Override
    public void addCommandResultListener(Consumer<CommandRecord> listener) {
        commandListeners.add(listener);
    }

    @Override
    public void removeCommandResultListener(Consumer<CommandRecord> listener) {
        commandListeners.remove(listener);
    }

    // ------------------------------------------------------------------ realtime

    @Override
    public synchronized void startRealtime() {
        if (isLoggedIn()) realtime().start();
    }

    @Override
    public synchronized void stopRealtime() {
        if (realtime != null) realtime.stop();
    }

    @Override
    public synchronized void networkAvailable() {
        sync.networkHint(true);
        if (realtime != null) realtime.networkAvailable();
    }

    @Override
    public synchronized void networkLost() {
        sync.networkHint(false);
        if (realtime != null) realtime.networkLost();
    }

    @Override
    public synchronized void resyncNow() {
        if (isLoggedIn()) realtime().resyncNow();
    }

    @Override
    public synchronized void setForeground(boolean inForeground) {
        foreground = inForeground;
        if (realtime != null) realtime.setForeground(inForeground);
    }

    @Override
    public void refresh() throws NexusException {
        ApiClient a = api();
        long marker = store.snapshotMarker();
        List<Device> devices = guard(a::listDevicesWithState);
        store.applySnapshot(devices, marker);
        store.replaceGroups(guard(a::listGroups));
    }

    // ------------------------------------------------------------------ devices

    @Override
    public CommandRecord sendCommand(String deviceId, CommandRequest request) throws NexusException {
        return guard(() -> api().submitCommand(deviceId, request));
    }

    @Override
    public CommandRecord command(String commandId) throws NexusException {
        return guard(() -> api().getCommand(commandId));
    }

    @Override
    public CommandPage commandHistory(String deviceId, String before) throws NexusException {
        return guard(() -> api().listDeviceCommands(deviceId, HISTORY_PAGE, before));
    }

    @Override
    public List<SimulatorProfile> simulatorProfiles() throws NexusException {
        SimulatorProfileList list = guard(() -> api().simulatorProfiles());
        return list == null || list.items == null ? new ArrayList<>() : list.items;
    }

    @Override
    public Device createDevice(CreateDeviceRequest request) throws NexusException {
        if (request.networkId == null) request.networkId = selected;
        Device d = managing(() -> api().createDevice(request));
        store.applyDevice(d);
        return d;
    }

    @Override
    public Device updateDevice(String deviceId, UpdateDeviceRequest request) throws NexusException {
        Device d = managing(() -> api().updateDevice(deviceId, request));
        store.applyDevice(d);
        if (request.groupIds != null) refreshGroupsQuietly(); // a move also changes the group it left
        return d;
    }

    @Override
    public void deleteDevice(String deviceId) throws NexusException {
        managing(() -> {
            api().deleteDevice(deviceId);
            return null;
        });
        store.removeDevice(deviceId);
    }

    @Override
    public Device setSimulatorOnline(String deviceId, boolean online) throws NexusException {
        Device d = managing(() -> api().setSimulatorConnectivity(deviceId, online));
        store.applyDevice(d);
        return d;
    }

    // ------------------------------------------------------------------ groups

    @Override
    public Group createGroup(String name) throws NexusException {
        CreateGroupRequest body = new CreateGroupRequest();
        body.name = name;
        body.networkId = selected;
        Group g = managing(() -> api().createGroup(body));
        store.applyGroupChange(g.id, g, false);
        return g;
    }

    @Override
    public Group createGroup(String name, List<String> deviceIds) throws NexusException {
        CreateGroupRequest body = new CreateGroupRequest();
        body.name = name;
        body.deviceIds = new ArrayList<>(deviceIds);
        body.networkId = selected;
        Group g = managing(() -> api().createGroup(body));
        store.applyGroupChange(g.id, g, false); // also takes the devices out of their old groups
        return g;
    }

    @Override
    public List<MembershipMove> addGroupMembers(String groupId, List<String> deviceIds) throws NexusException {
        return applied(managing(() -> api().addGroupMembers(groupId, deviceIds)));
    }

    @Override
    public List<MembershipMove> removeGroupMember(String groupId, String deviceId) throws NexusException {
        return applied(managing(() -> api().removeGroupMember(groupId, deviceId)));
    }

    private List<MembershipMove> applied(GroupMembershipChange change) {
        store.applyMembershipChange(change);
        List<MembershipMove> out = new ArrayList<>();
        if (change.moved != null) {
            for (MovedDevice m : change.moved) out.add(new MembershipMove(m.deviceId, m.fromGroupId, m.toGroupId));
        }
        return out;
    }

    @Override
    public Group renameGroup(String groupId, String name) throws NexusException {
        UpdateGroupRequest body = new UpdateGroupRequest();
        body.name = name;
        Group g = managing(() -> api().updateGroup(groupId, body));
        store.applyGroupChange(g.id, g, false);
        return g;
    }

    @Override
    public void deleteGroup(String groupId) throws NexusException {
        managing(() -> {
            api().deleteGroup(groupId);
            return null;
        });
        store.applyGroupChange(groupId, null, true);
    }

    @Override
    public Group setGroupMembers(String groupId, List<String> deviceIds) throws NexusException {
        SetGroupMembersRequest body = new SetGroupMembersRequest();
        body.deviceIds = new ArrayList<>(deviceIds);
        Group g = managing(() -> api().setGroupMembers(groupId, body));
        store.applyGroupChange(g.id, g, false);
        refreshGroupsQuietly(); // devices moved in from other groups
        return g;
    }

    @Override
    public GroupCommandResponse sendGroupCommand(String groupId, String capability, Object value, String idempotencyKey)
            throws NexusException {
        return guard(() -> api().executeGroupCommand(groupId, capability, value, idempotencyKey));
    }

    /** The hub's {@code group:changed} messages normally do this; a failure here is not the user's problem. */
    private void refreshGroupsQuietly() {
        try {
            store.replaceGroups(guard(() -> api().listGroups()));
        } catch (NexusException ignored) {
            // The next resync or group:changed message corrects the store.
        }
    }

    // ------------------------------------------------------------------ discovery

    @Override
    public List<DiscoveryCandidate> candidates() throws NexusException {
        CandidateListResponse r = managing(() -> api().listCandidates());
        return r == null || r.items == null ? new ArrayList<>() : r.items;
    }

    @Override
    public List<DiscoveryCandidate> scanDiscovery() throws NexusException {
        CandidateListResponse r = managing(() -> api().scanDiscovery(new ScanRequest())); // serialises as {}
        return r == null || r.items == null ? new ArrayList<>() : r.items;
    }

    @Override
    public Device approveCandidate(String candidateId, String name) throws NexusException {
        ApproveCandidateRequest body = new ApproveCandidateRequest();
        body.name = name == null || name.trim().isEmpty() ? null : name.trim();
        body.networkId = selected;
        Device d = managing(() -> api().approveCandidate(candidateId, body));
        if (d != null) store.applyDevice(d);
        return d;
    }

    @Override
    public void rejectCandidate(String candidateId) throws NexusException {
        managing(() -> {
            api().rejectCandidate(candidateId);
            return null;
        });
    }

    // ------------------------------------------------------------------ events

    @Override
    public EventPage events(String before) throws NexusException {
        String network = selected;
        return guard(() -> api().listEvents(EVENT_PAGE, before, null, null, null, network));
    }

    // ------------------------------------------------------------------ helpers

    private interface Call<T> {
        T run() throws NexusException;
    }

    /**
     * A management call. 403 or 404 means this screen is out of date (the role or the access
     * changed, or the thing is gone or hidden): reload both; the caller shows the hub's message.
     */
    private <T> T managing(Call<T> call) throws NexusException {
        try {
            return guard(call);
        } catch (NexusApiException e) {
            if (e.status() == 403 || e.status() == 404) {
                refreshMeQuietly();
                realtimeIo.execute(() -> {
                    try {
                        if (isLoggedIn()) refresh();
                    } catch (NexusException ignored) {
                        // The next resync repairs the store.
                    }
                });
            }
            throw e;
        }
    }

    /** A 401 from any authenticated call ends the session (the banner routes to login). */
    private <T> T guard(Call<T> call) throws NexusException {
        try {
            return call.run();
        } catch (NexusApiException e) {
            if (e.isUnauthenticated()) {
                signOutReason = e.getMessage();
                stopRealtime();
                Live.set(connectionLive, ConnectionState.UNAUTHENTICATED);
            }
            throw e;
        }
    }
}
