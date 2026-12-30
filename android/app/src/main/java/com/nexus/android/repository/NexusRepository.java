package com.nexus.android.repository;

import androidx.lifecycle.LiveData;
import com.nexus.core.dto.UserGroup;
import com.nexus.core.dto.UdpDeviceCredentials;
import com.nexus.core.dto.ServerUdpInfo;
import com.nexus.core.dto.GoogleAccountStatus;
import com.nexus.core.dto.GoogleSignupOffer;
import com.nexus.core.dto.Access;
import com.nexus.core.AccountUrl;
import com.nexus.core.dto.AccountLink;
import com.nexus.core.dto.AccountTokenInfo;
import com.nexus.core.dto.UserList;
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
import com.nexus.core.dto.CreateNetworkResponse;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.HubCode;
import com.nexus.core.dto.IssuedHubCode;
import com.nexus.core.dto.IssuedJoinCode;
import com.nexus.core.dto.JoinCode;
import com.nexus.core.dto.JoinPreview;
import com.nexus.core.dto.MyNetwork;
import com.nexus.core.dto.NetworkMember;
import com.nexus.core.dto.NetworkMembership;
import com.nexus.core.dto.GroupCommandResponse;
import com.nexus.core.dto.HealthResponse;
import com.nexus.core.dto.SessionSummary;
import com.nexus.core.dto.SetupStatus;
import com.nexus.core.dto.SimulatorProfile;
import com.nexus.core.dto.UpdateDeviceRequest;
import com.nexus.core.dto.User;
import com.nexus.core.present.MembershipMove;
import com.nexus.core.ws.Payloads;
import java.util.List;
import java.util.function.Consumer;

/**
 * The app's single gateway to {@code :core}. Blocking methods must run off the main thread (the
 * ViewModels use an executor). LiveData values are always delivered on the main thread.
 */
public interface NexusRepository {
    // ---- server ----
    /** The saved hub, or null before the first setup. */
    ServerConfig server();

    /** {@code GET /health} against a candidate address (nothing is saved). */
    HealthResponse testConnection(ServerConfig config) throws NexusException;

    /**
     * Remembers the hub. Switching to a different hub stops realtime and drops the device cache;
     * tokens are kept per hub (AND-003), so the new hub needs its own sign-in unless it has one.
     */
    void saveServer(ServerConfig config);

    // ---- session ----
    /** True when the configured hub has a stored session token. */
    boolean isLoggedIn();

    /** True when a session token is stored for {@code hub} (used to word the hub-switch prompt). */
    boolean hasSession(ServerConfig hub);

    void login(String username, String password) throws NexusException;

    /** Revokes the session on the hub (best effort) and forgets it locally. */
    void logout();

    /** Forgets the session locally (the hub already rejected it). */
    void clearSession();

    /**
     * Why the hub last ended this hub's session (the 4001 close reason, or the 401 message), or
     * null. Read it before {@link #clearSession()} to show it on the sign-in screen.
     */
    String signOutReason();

    // ---- accounts (ADR-0008) ----
    /** {@code GET /auth/setup} on the configured hub (public). */
    SetupStatus setupStatus() throws NexusException;

    /** Creates the first admin on the configured hub and keeps its session (like {@link #login}). */
    void completeSetup(String username, String password, String setupCode) throws NexusException;

    // ------------------------------------------------------------------ join, reset, Google (ADR-0014)

    /** Signs in with a Google ID token (POST /auth/google/token). */
    /** A nonce for the next Google ID token; null from a hub that has none to give. */
    String googleNonce() throws NexusException;

    /** Signs in, or returns the offer to create the account (then nothing is signed in). */
    GoogleSignupOffer googleSignIn(String idToken, String nonce) throws NexusException;

    void googleSignUp(String ticket, String username, String password) throws NexusException;

    void forgotPassword(String identifier) throws NexusException;

    void verifyEmail(String token) throws NexusException;

    void resendVerification() throws NexusException;

    void setEmail(String email, String currentPassword) throws NexusException;

    /** With the password, or a Google ID token for an account without one; signs this phone out. */
    void deleteAccount(String currentPassword, String idToken) throws NexusException;

    /** Who a join or reset link is for; 410 once used or expired. */
    AccountTokenInfo accountLinkInfo(AccountUrl.Kind kind, String token) throws NexusException;

    /** Joins with a new password and signs in. */
    void join(String token, String password) throws NexusException;

    /** Joins with a Google identity and signs in. */
    void joinWithGoogle(String token, String idToken) throws NexusException;

    /** Sets a new password with a reset link (does not sign in). */
    void completePasswordReset(String token, String password) throws NexusException;

    /** The signed-in user (from sign-in or {@link #refreshMe()}); null when unknown. */
    LiveData<User> user();

    /** {@code GET /auth/me}: refreshes {@link #user()} (the role decides what admin UI shows). */
    User refreshMe() throws NexusException;

    /** Changes the password; the hub signs out every other session of this user. */
    void changePassword(String currentPassword, String newPassword) throws NexusException;

    List<SessionSummary> sessions() throws NexusException;

    void revokeSession(String sessionId) throws NexusException;

    /** Signs out every session but this one; returns how many. */
    int revokeOtherSessions() throws NexusException;

    /** Admin: the accounts and how the hub sends mail. */
    UserList userList() throws NexusException;

    /** Admin: creates an invited account and emails (or, with mail off, returns) its join link. */
    User inviteUser(String username, String email, String role) throws NexusException;

    User resendInvitation(String userId) throws NexusException;

    void revokeInvitation(String userId) throws NexusException;

    User disableUser(String userId) throws NexusException;

    User enableUser(String userId) throws NexusException;

    AccountLink sendPasswordReset(String userId) throws NexusException;

    User setUserRole(String userId, String role) throws NexusException;

    void deleteUser(String userId) throws NexusException;

    void resetUserPassword(String userId, String newPassword) throws NexusException;

    /** Admin: gives an older account an email address (so it can get reset links). */
    User setUserEmail(String userId, String email) throws NexusException;

    // ---- what this account may use (ADR-0015) ----
    /** From {@code GET /auth/me} and {@code access.changed}; null until known. */
    LiveData<Access> access();

    /** Your own Google link ({@code GET /auth/me}); null until known. */
    LiveData<GoogleAccountStatus> google();

    void linkGoogle(String idToken, String currentPassword) throws NexusException;

    void unlinkGoogle() throws NexusException;

    // ---- sign-up and networks (ADR-0016) ----
    /** Creates an account in no network and keeps its session (like {@link #login}). */
    void signup(String username, String password, String email) throws NexusException;

    /**
     * The network every list and every create request is about: remembered per account and hub.
     * Null before {@code /auth/me}, in no network, and on hubs without networks. {@link #store()},
     * {@link #events} and {@link #userGroups()} show only this network.
     */
    LiveData<String> selectedNetwork();

    /** Ignored for a network the account is not in. */
    void selectNetwork(String networkId);

    /** The admins the join preview named for a pending request; empty when unknown. */
    List<String> pendingAdmins(String networkId);

    /** Uses nothing. One call per user action: tries are limited. */
    JoinPreview previewJoinCode(String code) throws NexusException;

    /** Joins (or asks to), refreshes the account and selects the network. */
    NetworkMembership joinNetwork(String code, List<String> admins) throws NexusException;

    /** {@code hubCode} null for the hub's owner. Selects the new network. */
    CreateNetworkResponse createNetwork(String name, String hubCode) throws NexusException;

    List<MyNetwork> networks() throws NexusException;

    void renameNetwork(String networkId, String name) throws NexusException;

    void setApproveJoins(String networkId, boolean approve) throws NexusException;

    /** {@code typedName} is what the person typed to confirm. */
    void deleteNetwork(String networkId, String typedName) throws NexusException;

    void leaveNetwork(String networkId) throws NexusException;

    List<NetworkMember> networkMembers(String networkId) throws NexusException;

    void setMemberRole(String networkId, String userId, String role) throws NexusException;

    void approveMember(String networkId, String userId) throws NexusException;

    /** Removes a member or turns down a request; the hub also cancels the join code. */
    void removeMember(String networkId, String userId) throws NexusException;

    /** The usable join code's limits, or null; never the code. */
    JoinCode joinCode(String networkId) throws NexusException;

    /** The code is in the answer only: show it once, never store or log it. */
    IssuedJoinCode makeJoinCode(String networkId) throws NexusException;

    void revokeJoinCode(String networkId) throws NexusException;

    /** Hub owner. */
    List<HubCode> hubCodes() throws NexusException;

    /** Hub owner. Shown once, like a join code. */
    IssuedHubCode makeHubCode() throws NexusException;

    void revokeHubCode(String id) throws NexusException;

    // ---- user groups (admin) ----
    List<UserGroup> userGroups() throws NexusException;

    UserGroup createUserGroup(String name, String description) throws NexusException;

    UserGroup updateUserGroup(String id, String name, String description) throws NexusException;

    void deleteUserGroup(String id) throws NexusException;

    UserGroup setUserGroupMembers(String id, List<String> userIds) throws NexusException;

    UserGroup setUserGroupGrants(String id, List<String> deviceGroupIds) throws NexusException;

    // ---- real devices over UDP (admin) ----
    /** What the hub has enabled ({@code GET /server/info}); null when UDP devices are off. */
    ServerUdpInfo udpInfo() throws NexusException;

    /** The answer holds the device key: show it once, never store or log it. */
    UdpDeviceCredentials provisionUdpDevice(String name, String type, String via) throws NexusException;

    UdpDeviceCredentials rotateUdpKey(String deviceId) throws NexusException;

    void revokeUdpKey(String deviceId) throws NexusException;

    // ---- live data ----
    LiveData<DeviceStore.Snapshot> store();

    LiveData<ConnectionState> connection();

    /** The sync indicator (ADR-0008): Live / Reconnecting / Offline / Resynced / Signed out. */
    LiveData<SyncStatus> sync();

    /** The last {@code server:status} of the connected hub; null when unknown or not connected. */
    LiveData<Payloads.Status> serverStatus();

    void addCommandResultListener(Consumer<CommandRecord> listener);

    void removeCommandResultListener(Consumer<CommandRecord> listener);

    // ---- realtime lifecycle ----
    void startRealtime();

    void stopRealtime();

    void networkAvailable();

    void networkLost();

    /** App visibility (ForegroundTracker): realtime retries run only in the foreground. */
    void setForeground(boolean foreground);

    /** "Resync now": reconnect, subscribe and take a fresh snapshot (ADR-0008). */
    void resyncNow();

    /** Pull-to-refresh: fetch the snapshot and merge it with the version rule. */
    void refresh() throws NexusException;

    // ---- devices ----
    /**
     * One user action: a fresh idempotency key, reused only for automatic retries when no response
     * arrived (CCR-REV-001). Throws {@link com.nexus.core.NexusApiException} (409 on key conflict).
     */
    CommandRecord sendCommand(String deviceId, CommandRequest request) throws NexusException;

    /** {@code GET /commands/:id}: the polling fallback for a command whose realtime result was missed. */
    CommandRecord command(String commandId) throws NexusException;

    /** One page of a device's command history, newest first. */
    CommandPage commandHistory(String deviceId, String before) throws NexusException;

    List<SimulatorProfile> simulatorProfiles() throws NexusException;

    Device createDevice(CreateDeviceRequest request) throws NexusException;

    Device updateDevice(String deviceId, UpdateDeviceRequest request) throws NexusException;

    void deleteDevice(String deviceId) throws NexusException;

    Device setSimulatorOnline(String deviceId, boolean online) throws NexusException;

    // ---- groups ----
    Group createGroup(String name) throws NexusException;

    /** Creates a group holding these devices (devices in another group move here, ADR-0011). */
    Group createGroup(String name, List<String> deviceIds) throws NexusException;

    /** Moves devices into the group, leaving its other members alone (ADR-0012); returns what changed. */
    List<MembershipMove> addGroupMembers(String groupId, List<String> deviceIds) throws NexusException;

    /** Takes one device out of the group (404 if it is not a member); returns what changed. */
    List<MembershipMove> removeGroupMember(String groupId, String deviceId) throws NexusException;

    Group renameGroup(String groupId, String name) throws NexusException;

    void deleteGroup(String groupId) throws NexusException;

    /**
     * Replaces the group's members; a device that is in another group moves here (ADR-0011) and
     * both groups in the store are updated.
     */
    Group setGroupMembers(String groupId, List<String> deviceIds) throws NexusException;

    /**
     * One group action ({@code POST /groups/:id/commands}): a fresh key when {@code idempotencyKey}
     * is null, reused only for automatic retries of this call. Each submitted member's result then
     * arrives like a single command's: through {@link #addCommandResultListener} or {@link #command}.
     */
    GroupCommandResponse sendGroupCommand(String groupId, String capability, Object value, String idempotencyKey)
            throws NexusException;

    // ---- discovery (FR-DISC-05) ----
    List<DiscoveryCandidate> candidates() throws NexusException;

    /** {@code POST /discovery/scan} with body {@code {}} (all sources). */
    List<DiscoveryCandidate> scanDiscovery() throws NexusException;

    /** Approves a candidate (optionally renamed); the new device is applied to the store. */
    Device approveCandidate(String candidateId, String name) throws NexusException;

    void rejectCandidate(String candidateId) throws NexusException;

    /**
     * Networks whose activity the hub hides from this account (canSeeActivity false in GET /networks,
     * contract 2.4.0). Empty until known, and when the hub says nothing: activity then shows as it did.
     * The hub still refuses what it must.
     */
    LiveData<java.util.Set<String>> hiddenActivityNetworks();

    // ---- events ----
    /** One page of the event log, newest first; {@code before} is the previous page's cursor. */
    EventPage events(String before) throws NexusException;
}
