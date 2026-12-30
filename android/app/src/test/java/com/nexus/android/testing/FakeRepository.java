package com.nexus.android.testing;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.core.ConnectionState;
import com.nexus.core.DeviceStore;
import com.nexus.core.NexusException;
import com.nexus.core.ServerConfig;
import com.nexus.core.SyncStatus;
import com.nexus.core.dto.CommandPage;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.CommandRequest;
import com.nexus.core.dto.CreateDeviceRequest;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.DiscoveryCandidate;
import com.nexus.core.dto.EventPage;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.GroupCommandResponse;
import com.nexus.core.dto.CreateNetworkResponse;
import com.nexus.core.dto.HubCode;
import com.nexus.core.dto.IssuedHubCode;
import com.nexus.core.dto.IssuedJoinCode;
import com.nexus.core.dto.JoinCode;
import com.nexus.core.dto.JoinPreview;
import com.nexus.core.dto.MyNetwork;
import com.nexus.core.dto.NetworkMember;
import com.nexus.core.dto.NetworkMembership;
import com.nexus.core.dto.HealthResponse;
import com.nexus.core.dto.SessionSummary;
import com.nexus.core.dto.SetupStatus;
import com.nexus.core.dto.SimulatorProfile;
import com.nexus.core.dto.UpdateDeviceRequest;
import com.nexus.core.dto.User;
import com.nexus.core.present.MembershipMove;
import com.nexus.core.ws.Payloads;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Consumer;

/** Scriptable in-memory repository for ViewModel and screen tests (the real DeviceStore merges). */
public final class FakeRepository implements NexusRepository {
    public ServerConfig server;
    public boolean loggedIn;
    /** Hubs that have a stored session (for the hub-switch prompt). */
    public final java.util.Set<ServerConfig> sessions = new java.util.HashSet<>();
    public final MutableLiveData<Payloads.Status> serverStatus = new MutableLiveData<>();
    public final List<DiscoveryCandidate> candidates = new CopyOnWriteArrayList<>();
    public final Deque<CommandPage> historyPages = new ArrayDeque<>();
    public final List<String> historyCursors = new ArrayList<>();
    /** Hosts for which testConnection fails (scan fallback tests). */
    public final java.util.Set<String> unreachable = new java.util.HashSet<>();
    public final DeviceStore store = new DeviceStore();
    public final MutableLiveData<DeviceStore.Snapshot> storeLive = new MutableLiveData<>();
    public final MutableLiveData<ConnectionState> connection = new MutableLiveData<>(ConnectionState.ONLINE);
    public final List<String> calls = new CopyOnWriteArrayList<>();
    public final List<CommandRequest> commands = new CopyOnWriteArrayList<>();
    private final List<Consumer<CommandRecord>> commandListeners = new CopyOnWriteArrayList<>();

    public CreateDeviceRequest lastCreate;
    public UpdateDeviceRequest lastUpdate;
    public NexusException loginError;
    public NexusException healthError;
    public NexusException commandError;
    public CommandRecord commandResponse;
    public NexusException failNext;
    public List<SimulatorProfile> profiles = new ArrayList<>();
    public final Deque<EventPage> eventPages = new ArrayDeque<>();
    public final List<String> eventCursors = new ArrayList<>();

    // ---- accounts (AND-004) ----
    public final MutableLiveData<SyncStatus> sync = new MutableLiveData<>(SyncStatus.offline());
    public final MutableLiveData<User> user = new MutableLiveData<>();
    public SetupStatus setupStatus;
    public NexusException setupStatusError;
    public String signOutReason;
    public final List<SessionSummary> accountSessions = new CopyOnWriteArrayList<>();
    public final List<User> users = new CopyOnWriteArrayList<>();
    /** The hub's mail transport in GET /users. */
    public String mailTransport = "smtp";
    public com.nexus.core.dto.AccountTokenInfo linkInfo;
    public NexusException linkError;
    /** Thrown by the next account/admin call (and cleared). */
    public NexusException accountError;
    /** Every code the fake received (to prove the UI passes the typed code through untouched). */
    public final List<String> codes = new CopyOnWriteArrayList<>();

    public FakeRepository() {
        store.addListener(s -> Live.set(storeLive, s));
    }

    /** A configured, logged-in repository with the test light and sensor. */
    public static FakeRepository withDevices() {
        FakeRepository r = new FakeRepository();
        r.server = ServerConfig.of("192.168.1.20", 3000);
        r.loggedIn = true;
        r.user.setValue(TestData.user("usr_01JF8Z3W5Q9V2K7M4N6P8R0001", "owner", "admin"));
        r.store.applySnapshot(List.of(TestData.light(), TestData.sensor()), r.store.snapshotMarker());
        r.store.replaceGroups(List.of(TestData.group()));
        return r;
    }

    public void emitCommandResult(CommandRecord r) {
        for (Consumer<CommandRecord> l : commandListeners) l.accept(r);
    }

    private void maybeFail() throws NexusException {
        NexusException e = failNext;
        failNext = null;
        if (e != null) throw e;
    }

    @Override public ServerConfig server() { return server; }

    @Override
    public HealthResponse testConnection(ServerConfig config) throws NexusException {
        calls.add("health " + config.display());
        if (healthError != null) throw healthError;
        if (unreachable.contains(config.host())) throw new com.nexus.core.ConnectivityException(new java.io.IOException("unreachable"));
        HealthResponse h = new HealthResponse();
        h.status = "ok";
        h.version = "0.1.0";
        return h;
    }

    @Override
    public void saveServer(ServerConfig config) {
        calls.add("saveServer " + config.display());
        if (!config.equals(server)) loggedIn = false;
        server = config;
    }

    @Override public boolean isLoggedIn() { return loggedIn && server != null; }

    @Override public boolean hasSession(ServerConfig hub) { return sessions.contains(hub); }

    @Override public LiveData<Payloads.Status> serverStatus() { return serverStatus; }

    @Override public void setForeground(boolean foreground) { calls.add("foreground " + foreground); }

    @Override
    public CommandPage commandHistory(String deviceId, String before) throws NexusException {
        historyCursors.add(String.valueOf(before));
        maybeFail();
        CommandPage empty = new CommandPage();
        empty.items = new ArrayList<>();
        return historyPages.isEmpty() ? empty : historyPages.poll();
    }

    @Override
    public List<DiscoveryCandidate> candidates() throws NexusException {
        calls.add("candidates");
        maybeFail();
        return new ArrayList<>(candidates);
    }

    @Override
    public List<DiscoveryCandidate> scanDiscovery() throws NexusException {
        calls.add("scan");
        maybeFail();
        return new ArrayList<>(candidates);
    }

    @Override
    public Device approveCandidate(String candidateId, String name) throws NexusException {
        calls.add("approve " + candidateId + " " + name);
        maybeFail();
        candidates.removeIf(c -> c.id.equals(candidateId));
        Device d = TestData.light();
        d.id = "dev_01JF8Z3W5Q9V2K7M4N6P8R0010";
        if (name != null) d.name = name;
        store.applyDevice(d);
        return d;
    }

    @Override
    public void rejectCandidate(String candidateId) throws NexusException {
        calls.add("reject " + candidateId);
        maybeFail();
        candidates.removeIf(c -> c.id.equals(candidateId));
    }

    @Override
    public void login(String username, String password) throws NexusException {
        calls.add("login " + username);
        if (loginError != null) throw loginError;
        loggedIn = true;
    }

    @Override
    public void logout() {
        calls.add("logout");
        clearSession();
    }

    @Override
    public void clearSession() {
        calls.add("clearSession");
        loggedIn = false;
    }

    @Override public LiveData<DeviceStore.Snapshot> store() { return storeLive; }

    @Override public LiveData<ConnectionState> connection() { return connection; }

    @Override public LiveData<SyncStatus> sync() { return sync; }

    @Override public void resyncNow() { calls.add("resyncNow"); }

    @Override public String signOutReason() { return signOutReason; }

    private void accountFail() throws NexusException {
        NexusException e = accountError;
        accountError = null;
        if (e != null) throw e;
    }

    @Override
    public SetupStatus setupStatus() throws NexusException {
        calls.add("setupStatus");
        if (setupStatusError != null) throw setupStatusError;
        if (setupStatus != null) return setupStatus;
        SetupStatus s = new SetupStatus();
        s.needsSetup = false;
        s.codeRequired = false;
        return s;
    }

    @Override
    public void completeSetup(String username, String password, String setupCode) throws NexusException {
        calls.add("completeSetup " + username);
        codes.add(String.valueOf(setupCode));
        accountFail();
        loggedIn = true;
        Live.set(user, TestData.user("usr_01JF8Z3W5Q9V2K7M4N6P8R0001", username, "admin"));
    }

    private void signIn(String name) {
        loggedIn = true;
        Live.set(user, TestData.user("usr_01JF8Z3W5Q9V2K7M4N6P8R0009", name, "member"));
    }

    @Override
    public com.nexus.core.dto.GoogleSignupOffer googleSignIn(String idToken, String nonce) throws NexusException {
        calls.add("googleSignIn " + idToken);
        googleNonces.add(String.valueOf(nonce));
        accountFail();
        if (signupOffer != null) return signupOffer;
        signIn("sam");
        return null;
    }

    // ---- accounts on the online hub (AND-010) ----
    public String nonce = "test-nonce-0123456789";
    public NexusException nonceError;
    public final List<String> googleNonces = new CopyOnWriteArrayList<>();
    public com.nexus.core.dto.GoogleSignupOffer signupOffer;

    @Override
    public String googleNonce() throws NexusException {
        calls.add("googleNonce");
        if (nonceError != null) throw nonceError;
        return nonce;
    }

    @Override
    public void googleSignUp(String ticket, String username, String password) throws NexusException {
        calls.add("googleSignUp " + ticket + " " + username + " " + password);
        accountFail();
        signIn(username);
    }

    @Override
    public void forgotPassword(String identifier) throws NexusException {
        calls.add("forgot " + identifier);
        accountFail();
    }

    @Override
    public void verifyEmail(String token) throws NexusException {
        calls.add("verifyEmail " + token);
        accountFail();
    }

    @Override
    public void resendVerification() throws NexusException {
        calls.add("resend");
        accountFail();
    }

    @Override
    public void setEmail(String email, String currentPassword) throws NexusException {
        calls.add("setEmail " + email + " " + currentPassword);
        accountFail();
    }

    @Override
    public void deleteAccount(String currentPassword, String idToken) throws NexusException {
        calls.add("deleteAccount " + currentPassword + " " + idToken);
        accountFail();
        clearSession();
    }

    @Override
    public com.nexus.core.dto.AccountTokenInfo accountLinkInfo(com.nexus.core.AccountUrl.Kind kind, String token) throws NexusException {
        calls.add("linkInfo " + kind + " " + token);
        if (linkError != null) throw linkError;
        if (linkInfo != null) return linkInfo;
        com.nexus.core.dto.AccountTokenInfo i = new com.nexus.core.dto.AccountTokenInfo();
        i.name = "sam";
        i.email = "sam@example.com";
        i.expiresAt = "2026-12-28T10:00:00.000Z";
        return i;
    }

    @Override
    public void join(String token, String password) throws NexusException {
        calls.add("join " + token);
        accountFail();
        signIn("sam");
    }

    @Override
    public void joinWithGoogle(String token, String idToken) throws NexusException {
        calls.add("joinWithGoogle " + token + " " + idToken);
        accountFail();
        signIn("sam");
    }

    @Override
    public void completePasswordReset(String token, String password) throws NexusException {
        calls.add("completeReset " + token);
        accountFail();
    }

    @Override public LiveData<User> user() { return user; }

    @Override
    public User refreshMe() throws NexusException {
        calls.add("me");
        return user.getValue();
    }

    @Override
    public void changePassword(String currentPassword, String newPassword) throws NexusException {
        calls.add("changePassword");
        accountFail();
        accountSessions.removeIf(s -> !Boolean.TRUE.equals(s.current));
    }

    @Override
    public List<SessionSummary> sessions() throws NexusException {
        calls.add("sessions");
        accountFail();
        return new ArrayList<>(accountSessions);
    }

    @Override
    public void revokeSession(String sessionId) throws NexusException {
        calls.add("revokeSession " + sessionId);
        accountFail();
        accountSessions.removeIf(s -> s.id.equals(sessionId));
    }

    @Override
    public int revokeOtherSessions() throws NexusException {
        calls.add("revokeOthers");
        accountFail();
        int before = accountSessions.size();
        accountSessions.removeIf(s -> !Boolean.TRUE.equals(s.current));
        return before - accountSessions.size();
    }

    @Override
    public com.nexus.core.dto.UserList userList() throws NexusException {
        calls.add("users");
        accountFail();
        com.nexus.core.dto.UserList l = new com.nexus.core.dto.UserList();
        l.items = new ArrayList<>(users);
        l.mail = new com.nexus.core.dto.MailStatus();
        l.mail.transport = mailTransport;
        return l;
    }

    private com.nexus.core.dto.AccountLink link() {
        com.nexus.core.dto.AccountLink l = new com.nexus.core.dto.AccountLink();
        l.expiresAt = "2026-12-28T10:00:00.000Z";
        l.delivery = "none".equals(mailTransport) ? "manual" : "queued";
        if ("none".equals(mailTransport)) l.link = "http://192.168.1.20:3000/join/fake-link-token-0123456789";
        return l;
    }

    private User byId(String id) {
        return users.stream().filter(u -> u.id.equals(id)).findFirst().orElseThrow(IllegalStateException::new);
    }

    @Override
    public User inviteUser(String username, String email, String role) throws NexusException {
        calls.add("invite " + username + " " + email + " " + role);
        accountFail();
        User u = TestData.user("usr_01JF8Z3W5Q9V2K7M4N6P8R00" + (10 + users.size()), username, role);
        u.email = email;
        u.status = "invited";
        u.invitation = link();
        users.add(u);
        return u;
    }

    @Override
    public User resendInvitation(String userId) throws NexusException {
        calls.add("resend " + userId);
        accountFail();
        User u = byId(userId);
        u.invitation = link();
        return u;
    }

    @Override
    public void revokeInvitation(String userId) throws NexusException {
        calls.add("revokeInvitation " + userId);
        accountFail();
        users.removeIf(u -> u.id.equals(userId));
    }

    @Override
    public User disableUser(String userId) throws NexusException {
        calls.add("disable " + userId);
        accountFail();
        User u = byId(userId);
        u.status = "disabled";
        return u;
    }

    @Override
    public User enableUser(String userId) throws NexusException {
        calls.add("enable " + userId);
        accountFail();
        User u = byId(userId);
        u.status = "active";
        return u;
    }

    @Override
    public com.nexus.core.dto.AccountLink sendPasswordReset(String userId) throws NexusException {
        calls.add("sendReset " + userId);
        accountFail();
        return link();
    }

    @Override
    public User setUserRole(String userId, String role) throws NexusException {
        calls.add("setRole " + userId + " " + role);
        accountFail();
        for (User u : users) if (u.id.equals(userId)) u.role = role;
        return users.stream().filter(u -> u.id.equals(userId)).findFirst().orElse(null);
    }

    @Override
    public void deleteUser(String userId) throws NexusException {
        calls.add("deleteUser " + userId);
        accountFail();
        users.removeIf(u -> u.id.equals(userId));
    }

    @Override
    public void resetUserPassword(String userId, String newPassword) throws NexusException {
        calls.add("resetPassword " + userId);
        accountFail();
    }

    @Override public void addCommandResultListener(Consumer<CommandRecord> l) { commandListeners.add(l); }

    @Override public void removeCommandResultListener(Consumer<CommandRecord> l) { commandListeners.remove(l); }

    @Override public void startRealtime() { calls.add("startRealtime"); }

    @Override public void stopRealtime() { calls.add("stopRealtime"); }

    @Override public void networkAvailable() { calls.add("networkAvailable"); }

    @Override public void networkLost() { calls.add("networkLost"); }

    @Override
    public void refresh() throws NexusException {
        calls.add("refresh");
        maybeFail();
    }

    @Override
    public CommandRecord sendCommand(String deviceId, CommandRequest request) throws NexusException {
        commands.add(request);
        if (commandError != null) throw commandError;
        return commandResponse != null ? commandResponse : TestData.command("cmd_01JF8Z3W5Q9V2K7M4N6P8R0001", "succeeded", null);
    }

    @Override
    public List<SimulatorProfile> simulatorProfiles() throws NexusException {
        maybeFail();
        return profiles;
    }

    @Override
    public Device createDevice(CreateDeviceRequest request) throws NexusException {
        calls.add("createDevice " + request.name);
        lastCreate = request;
        maybeFail();
        Device d = TestData.light();
        d.id = "dev_01JF8Z3W5Q9V2K7M4N6P8R0009";
        d.name = request.name;
        store.applyDevice(d);
        return d;
    }

    @Override
    public Device updateDevice(String deviceId, UpdateDeviceRequest request) throws NexusException {
        calls.add("updateDevice " + request.name);
        lastUpdate = request;
        maybeFail();
        return store.snapshot().device(deviceId);
    }

    @Override
    public void deleteDevice(String deviceId) throws NexusException {
        calls.add("deleteDevice " + deviceId);
        maybeFail();
        store.removeDevice(deviceId);
    }

    @Override
    public Device setSimulatorOnline(String deviceId, boolean online) throws NexusException {
        calls.add("simOnline " + online);
        maybeFail();
        return store.snapshot().device(deviceId);
    }

    @Override
    public Group createGroup(String name) throws NexusException {
        calls.add("createGroup " + name);
        maybeFail();
        Group g = TestData.group();
        g.id = "grp_01JF8Z3W5Q9V2K7M4N6P8R0002";
        g.name = name;
        store.applyGroupChange(g.id, g, false);
        return g;
    }

    /** When set, membership calls wait for it (to look at the optimistic state). */
    public java.util.concurrent.CountDownLatch gate;

    private void membershipCall(String call) throws NexusException {
        calls.add(call);
        if (gate != null) {
            try {
                gate.await(5, java.util.concurrent.TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
        maybeFail();
    }

    private String groupOf(String deviceId) {
        Group g = com.nexus.core.present.GroupMoves.groupOf(deviceId, store.snapshot().groupList());
        return g == null ? null : g.id;
    }

    private void putMembers(Group old, List<String> ids) {
        Group g = new Group();
        g.id = old.id;
        g.name = old.name;
        g.deviceIds = ids;
        store.applyGroupChange(g.id, g, false);
    }

    @Override
    public Group createGroup(String name, List<String> deviceIds) throws NexusException {
        membershipCall("createGroup " + name + " " + deviceIds);
        Group g = new Group();
        g.id = "grp_01JF8Z3W5Q9V2K7M4N6P8R0009";
        g.name = name;
        g.deviceIds = new ArrayList<>(deviceIds);
        store.applyGroupChange(g.id, g, false);
        return g;
    }

    @Override
    public List<MembershipMove> addGroupMembers(String groupId, List<String> deviceIds) throws NexusException {
        membershipCall("add " + groupId + " " + deviceIds);
        Group g = store.snapshot().groups.get(groupId);
        if (g == null) throw new NexusException("Group not found", null) {};
        List<String> ids = new ArrayList<>(g.deviceIds);
        List<MembershipMove> moved = new ArrayList<>();
        for (String d : deviceIds) {
            if (ids.contains(d)) continue;
            moved.add(new MembershipMove(d, groupOf(d), groupId));
            ids.add(d);
        }
        putMembers(g, ids);
        return moved;
    }

    @Override
    public List<MembershipMove> removeGroupMember(String groupId, String deviceId) throws NexusException {
        membershipCall("remove " + groupId + " " + deviceId);
        Group g = store.snapshot().groups.get(groupId);
        if (g == null || !g.deviceIds.contains(deviceId)) throw new NexusException("Not a member", null) {};
        List<String> ids = new ArrayList<>(g.deviceIds);
        ids.remove(deviceId);
        putMembers(g, ids);
        return List.of(new MembershipMove(deviceId, groupId, null));
    }

    @Override
    public Group renameGroup(String groupId, String name) throws NexusException {
        calls.add("renameGroup " + name);
        maybeFail();
        return TestData.group();
    }

    @Override
    public void deleteGroup(String groupId) throws NexusException {
        calls.add("deleteGroup " + groupId);
        maybeFail();
        store.applyGroupChange(groupId, null, true);
    }

    @Override
    public Group setGroupMembers(String groupId, List<String> deviceIds) throws NexusException {
        calls.add("members " + deviceIds);
        maybeFail();
        Group g = TestData.group();
        g.id = groupId;
        Group old = store.snapshot().groups.get(groupId);
        if (old != null) g.name = old.name;
        g.deviceIds = new ArrayList<>(deviceIds);
        store.applyGroupChange(groupId, g, false); // like the real repository: the store applies the move
        return g;
    }

    /** What the next group command answers (null = every member submitted, pending). */
    public GroupCommandResponse groupCommandResponse;
    public final List<String> groupCommands = new CopyOnWriteArrayList<>();
    public final List<String> groupCommandKeys = new CopyOnWriteArrayList<>();
    public final java.util.Map<String, CommandRecord> commandRecords = new java.util.concurrent.ConcurrentHashMap<>();

    @Override
    public GroupCommandResponse sendGroupCommand(String groupId, String capability, Object value, String idempotencyKey)
            throws NexusException {
        groupCommands.add(groupId + " " + capability + "=" + value);
        groupCommandKeys.add(idempotencyKey);
        maybeFail();
        if (groupCommandResponse != null) return groupCommandResponse;
        GroupCommandResponse r = new GroupCommandResponse();
        r.groupId = groupId;
        r.items = new ArrayList<>();
        Group g = store.snapshot().groups.get(groupId);
        int n = 0;
        for (String id : g == null || g.deviceIds == null ? List.<String>of() : g.deviceIds) {
            com.nexus.core.dto.GroupCommandItem item = new com.nexus.core.dto.GroupCommandItem();
            item.deviceId = id;
            item.outcome = "submitted";
            item.command = TestData.command("cmd_01JF8Z3W5Q9V2K7M4N6P8R00A" + (n++), "pending", null);
            item.command.deviceId = id;
            r.items.add(item);
        }
        return r;
    }

    @Override
    public CommandRecord command(String commandId) throws NexusException {
        calls.add("command " + commandId);
        maybeFail();
        return commandRecords.getOrDefault(commandId, TestData.command(commandId, "pending", null));
    }

    @Override
    public EventPage events(String before) throws NexusException {
        eventCursors.add(String.valueOf(before));
        maybeFail();
        return eventPages.isEmpty() ? TestData.events(0, 0, null) : eventPages.poll();
    }

    // ---- access, Google link, user groups, real devices (AND-008) ----
    public final MutableLiveData<com.nexus.core.dto.Access> access = new MutableLiveData<>();
    public final MutableLiveData<com.nexus.core.dto.GoogleAccountStatus> google = new MutableLiveData<>();
    public final List<com.nexus.core.dto.UserGroup> userGroupList = new CopyOnWriteArrayList<>();
    public com.nexus.core.dto.ServerUdpInfo udp;
    public com.nexus.core.dto.UdpDeviceCredentials credentials;

    @Override public LiveData<com.nexus.core.dto.Access> access() { return access; }

    @Override public LiveData<com.nexus.core.dto.GoogleAccountStatus> google() { return google; }

    private void setLinked(boolean linked) {
        com.nexus.core.dto.GoogleAccountStatus g = new com.nexus.core.dto.GoogleAccountStatus();
        g.configured = true;
        g.linked = linked;
        google.setValue(g);
    }

    @Override
    public void linkGoogle(String idToken, String currentPassword) throws NexusException {
        calls.add("linkGoogle " + idToken + " " + currentPassword);
        accountFail();
        setLinked(true);
    }

    @Override
    public void unlinkGoogle() throws NexusException {
        calls.add("unlinkGoogle");
        accountFail();
        setLinked(false);
    }

    @Override
    public User setUserEmail(String userId, String email) throws NexusException {
        calls.add("setEmail " + userId + " " + email);
        accountFail();
        User u = byId(userId);
        u.email = email;
        return u;
    }

    @Override
    public List<com.nexus.core.dto.UserGroup> userGroups() throws NexusException {
        calls.add("userGroups");
        accountFail();
        return new ArrayList<>(userGroupList);
    }

    private com.nexus.core.dto.UserGroup userGroup(String id) {
        return userGroupList.stream().filter(g -> g.id.equals(id)).findFirst().orElseThrow(IllegalStateException::new);
    }

    @Override
    public com.nexus.core.dto.UserGroup createUserGroup(String name, String description) throws NexusException {
        calls.add("createUserGroup " + name + " " + description);
        accountFail();
        com.nexus.core.dto.UserGroup g = new com.nexus.core.dto.UserGroup();
        g.id = "ugr_01JF8Z3W5Q9V2K7M4N6P8R00" + (10 + userGroupList.size());
        g.name = name;
        g.description = description;
        g.userIds = new ArrayList<>();
        g.deviceGroupIds = new ArrayList<>();
        userGroupList.add(g);
        return g;
    }

    @Override
    public com.nexus.core.dto.UserGroup updateUserGroup(String id, String name, String description) throws NexusException {
        calls.add("updateUserGroup " + name + " " + description);
        accountFail();
        com.nexus.core.dto.UserGroup g = userGroup(id);
        g.name = name;
        g.description = description;
        return g;
    }

    @Override
    public void deleteUserGroup(String id) throws NexusException {
        calls.add("deleteUserGroup " + id);
        accountFail();
        userGroupList.removeIf(g -> g.id.equals(id));
    }

    @Override
    public com.nexus.core.dto.UserGroup setUserGroupMembers(String id, List<String> userIds) throws NexusException {
        calls.add("userGroupMembers " + userIds);
        accountFail();
        com.nexus.core.dto.UserGroup g = userGroup(id);
        g.userIds = new ArrayList<>(userIds);
        return g;
    }

    @Override
    public com.nexus.core.dto.UserGroup setUserGroupGrants(String id, List<String> deviceGroupIds) throws NexusException {
        calls.add("userGroupGrants " + deviceGroupIds);
        accountFail();
        com.nexus.core.dto.UserGroup g = userGroup(id);
        g.deviceGroupIds = new ArrayList<>(deviceGroupIds);
        return g;
    }

    @Override
    public com.nexus.core.dto.ServerUdpInfo udpInfo() throws NexusException {
        calls.add("udpInfo");
        maybeFail();
        return udp;
    }

    @Override
    public com.nexus.core.dto.UdpDeviceCredentials provisionUdpDevice(String name, String type, String via)
            throws NexusException {
        calls.add("provision " + name + " " + type + " " + via);
        maybeFail();
        if (credentials != null && credentials.device != null) store.applyDevice(credentials.device);
        return credentials;
    }

    @Override
    public com.nexus.core.dto.UdpDeviceCredentials rotateUdpKey(String deviceId) throws NexusException {
        calls.add("rotate " + deviceId);
        maybeFail();
        return credentials;
    }

    @Override
    public void revokeUdpKey(String deviceId) throws NexusException {
        calls.add("revoke " + deviceId);
        maybeFail();
    }

    // ---- sign-up and networks (AND-009) ----
    public final MutableLiveData<String> selected = new MutableLiveData<>();
    public final List<MyNetwork> networks = new CopyOnWriteArrayList<>();
    public final List<NetworkMember> members = new CopyOnWriteArrayList<>();
    public final List<HubCode> hubCodes = new CopyOnWriteArrayList<>();
    public final java.util.Map<String, List<String>> pendingAdmins = new java.util.HashMap<>();
    public NexusException signupError;
    public NexusException networkError;
    public JoinPreview preview;
    public NetworkMembership joinResult;
    public JoinCode joinCode;
    public IssuedJoinCode issuedJoinCode;
    public IssuedHubCode issuedHubCode;
    public CreateNetworkResponse created;
    /** Passwords received, to prove they are passed through once. */
    public final List<String> signups = new CopyOnWriteArrayList<>();
    public final List<String> signupEmails = new CopyOnWriteArrayList<>();

    private void maybeFailNetwork() throws NexusException {
        NexusException e = networkError;
        networkError = null;
        if (e != null) throw e;
    }

    @Override public void signup(String username, String password, String email) throws NexusException {
        signupEmails.add(String.valueOf(email));
        calls.add("signup " + username);
        signups.add(password);
        if (signupError != null) throw signupError;
        loggedIn = true;
    }

    @Override public LiveData<String> selectedNetwork() { return selected; }
    /** Networks whose activity the hub hides from the account (contract 2.4.0); tests set it. */
    public final MutableLiveData<java.util.Set<String>> activityHidden = new MutableLiveData<>(java.util.Collections.emptySet());
    @Override public LiveData<java.util.Set<String>> hiddenActivityNetworks() { return activityHidden; }

    @Override public void selectNetwork(String networkId) {
        calls.add("select " + networkId);
        selected.setValue(networkId);
    }

    @Override public List<String> pendingAdmins(String networkId) {
        return pendingAdmins.getOrDefault(networkId, new ArrayList<>());
    }

    @Override public JoinPreview previewJoinCode(String code) throws NexusException {
        calls.add("preview");
        codes.add(code);
        maybeFailNetwork();
        return preview;
    }

    @Override public NetworkMembership joinNetwork(String code, List<String> admins) throws NexusException {
        calls.add("join");
        codes.add(code);
        maybeFailNetwork();
        return joinResult;
    }

    @Override public CreateNetworkResponse createNetwork(String name, String hubCode) throws NexusException {
        calls.add("createNetwork " + name);
        codes.add(String.valueOf(hubCode));
        maybeFailNetwork();
        return created;
    }

    @Override public List<MyNetwork> networks() throws NexusException { return new ArrayList<>(networks); }
    @Override public void renameNetwork(String id, String name) throws NexusException { calls.add("rename " + name); maybeFailNetwork(); }
    @Override public void setApproveJoins(String id, boolean approve) throws NexusException { calls.add("approval " + approve); maybeFailNetwork(); }
    @Override public void deleteNetwork(String id, String typed) throws NexusException { calls.add("deleteNetwork " + typed); maybeFailNetwork(); }
    @Override public void leaveNetwork(String id) throws NexusException { calls.add("leave " + id); maybeFailNetwork(); }
    @Override public List<NetworkMember> networkMembers(String id) throws NexusException {
        calls.add("members " + id);
        return new ArrayList<>(members);
    }
    @Override public void setMemberRole(String id, String user, String role) throws NexusException { calls.add("role " + user + " " + role); maybeFailNetwork(); }
    @Override public void approveMember(String id, String user) throws NexusException { calls.add("approve " + user); maybeFailNetwork(); }
    @Override public void removeMember(String id, String user) throws NexusException { calls.add("remove " + user); maybeFailNetwork(); }
    @Override public JoinCode joinCode(String id) throws NexusException { return joinCode; }
    @Override public IssuedJoinCode makeJoinCode(String id) throws NexusException {
        calls.add("makeJoinCode");
        maybeFailNetwork();
        joinCode = issuedJoinCode;
        return issuedJoinCode;
    }
    @Override public void revokeJoinCode(String id) throws NexusException { calls.add("revokeJoinCode"); maybeFailNetwork(); joinCode = null; }
    @Override public List<HubCode> hubCodes() throws NexusException { maybeFailNetwork(); return new ArrayList<>(hubCodes); }
    @Override public IssuedHubCode makeHubCode() throws NexusException { calls.add("makeHubCode"); maybeFailNetwork(); return issuedHubCode; }
    @Override public void revokeHubCode(String id) throws NexusException { calls.add("revokeHubCode " + id); hubCodes.removeIf(c -> c.id.equals(id)); }
}
