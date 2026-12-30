package com.nexus.core;

import com.google.gson.JsonParseException;
import com.nexus.core.dto.DeleteAccountRequest;
import com.nexus.core.dto.ForgotPasswordRequest;
import com.nexus.core.dto.GoogleNonce;
import com.nexus.core.dto.GoogleSignInResponse;
import com.nexus.core.dto.GoogleSignupRequest;
import com.nexus.core.dto.SetEmailRequest;
import com.nexus.core.dto.AddNetworkAdminRequest;
import com.nexus.core.dto.CreateNetworkRequest;
import com.nexus.core.dto.CreateNetworkResponse;
import com.nexus.core.dto.DeleteNetworkRequest;
import com.nexus.core.dto.HubCode;
import com.nexus.core.dto.HubCodeList;
import com.nexus.core.dto.HubNetwork;
import com.nexus.core.dto.HubNetworkList;
import com.nexus.core.dto.IssuedHubCode;
import com.nexus.core.dto.IssuedJoinCode;
import com.nexus.core.dto.JoinCode;
import com.nexus.core.dto.JoinCodeRequest;
import com.nexus.core.dto.JoinCodeStatus;
import com.nexus.core.dto.JoinPreview;
import com.nexus.core.dto.MakeJoinCodeRequest;
import com.nexus.core.dto.MyNetwork;
import com.nexus.core.dto.Network;
import com.nexus.core.dto.NetworkList;
import com.nexus.core.dto.NetworkMember;
import com.nexus.core.dto.NetworkMemberList;
import com.nexus.core.dto.NetworkMembership;
import com.nexus.core.dto.SignupRequest;
import com.nexus.core.dto.UpdateNetworkMemberRequest;
import com.nexus.core.dto.UpdateNetworkRequest;
import com.nexus.core.dto.UserGroupList;
import com.nexus.core.dto.UserGroup;
import com.nexus.core.dto.UpdateUserGroupRequest;
import com.nexus.core.dto.UdpDeviceCredentials;
import com.nexus.core.dto.SetUserGroupMembersRequest;
import com.nexus.core.dto.SetUserGroupGrantsRequest;
import com.nexus.core.dto.ProvisionUdpDeviceRequest;
import com.nexus.core.dto.LinkGoogleRequest;
import com.nexus.core.dto.CreateUserGroupRequest;
import com.nexus.core.dto.AccountLink;
import com.nexus.core.dto.AccountTokenInfo;
import com.nexus.core.dto.AccountTokenRequest;
import com.nexus.core.dto.CompleteJoinRequest;
import com.nexus.core.dto.CompletePasswordResetRequest;
import com.nexus.core.dto.GoogleTokenRequest;
import com.nexus.core.dto.GroupMembershipChange;
import com.nexus.core.dto.AddGroupMembersRequest;
import com.nexus.core.dto.ApproveCandidateRequest;
import com.nexus.core.dto.CandidateListResponse;
import com.nexus.core.dto.ChangePasswordRequest;
import com.nexus.core.dto.CommandPage;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.CommandRequest;
import com.nexus.core.dto.CreateDeviceRequest;
import com.nexus.core.dto.CreateGroupRequest;
import com.nexus.core.dto.CreateUserRequest;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.DeviceListResponse;
import com.nexus.core.dto.DeviceState;
import com.nexus.core.dto.ErrorResponse;
import com.nexus.core.dto.EventPage;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.GroupCommandRequest;
import com.nexus.core.dto.GroupCommandResponse;
import com.nexus.core.dto.GroupListResponse;
import com.nexus.core.dto.HealthResponse;
import com.nexus.core.dto.LoginRequest;
import com.nexus.core.dto.LoginResponse;
import com.nexus.core.dto.MeResponse;
import com.nexus.core.dto.ResetPasswordRequest;
import com.nexus.core.dto.RevokeOthersResponse;
import com.nexus.core.dto.ScanRequest;
import com.nexus.core.dto.ServerInfo;
import com.nexus.core.dto.SessionList;
import com.nexus.core.dto.SessionSummary;
import com.nexus.core.dto.SetGroupMembersRequest;
import com.nexus.core.dto.SetupRequest;
import com.nexus.core.dto.SetupStatus;
import com.nexus.core.dto.SimConnectivityRequest;
import com.nexus.core.dto.SimulatorProfileList;
import com.nexus.core.dto.UpdateDeviceRequest;
import com.nexus.core.dto.UpdateGroupRequest;
import com.nexus.core.dto.UpdateUserRequest;
import com.nexus.core.dto.User;
import com.nexus.core.dto.UserList;
import java.io.IOException;
import java.lang.annotation.Annotation;
import java.lang.reflect.Type;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Supplier;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.ResponseBody;
import retrofit2.Call;
import retrofit2.Converter;
import retrofit2.Response;
import retrofit2.Retrofit;
import retrofit2.converter.gson.GsonConverterFactory;

/**
 * Synchronous REST client for the hub (contract {@code contracts/src/api.ts}). Every call either
 * returns the parsed body or throws:
 * <ul>
 *   <li>{@link NexusApiException} — the hub answered with a non-2xx status (code, message, details
 *       from the contract error body), or with a 2xx body that could not be parsed;</li>
 *   <li>{@link ConnectivityException} — no HTTP response (refused, timeout, reset).</li>
 * </ul>
 * The Bearer token (ADR-0003) is read on every request from the injected {@link TokenSource}, for
 * this client's own hub only, and attached only to requests addressed to that hub (AND-003: tokens
 * are scoped per hub). Calls block: never use them on the Android main thread.
 */
public final class ApiClient {
    /** Attempts per user action for {@link #submitCommand}: the first try plus two automatic retries. */
    public static final int COMMAND_ATTEMPTS = 3;

    private final ServerConfig config;
    private final TokenSource tokens;
    private final OkHttpClient http;
    private final NexusApi api;

    /** A client whose token supplier already belongs to {@code config}'s hub. */
    public ApiClient(ServerConfig config, Supplier<String> token) {
        this(config, token, defaultHttpClient());
    }

    public ApiClient(ServerConfig config, Supplier<String> token, OkHttpClient base) {
        this(config, hub -> token.get(), base);
    }

    /** @param base shared OkHttp client (connection pool, timeouts); a Bearer interceptor is added. */
    public ApiClient(ServerConfig config, TokenSource tokens, OkHttpClient base) {
        this.config = config;
        this.tokens = tokens;
        HttpUrl home = HttpUrl.get(config.baseUrl());
        // The API never redirects, and following one could leave https or leave the home network.
        this.http = base.newBuilder().followRedirects(false).followSslRedirects(false).addInterceptor(chain -> {
            Request req = chain.request();
            if (req.header("Authorization") == null && sameHub(home, req.url())) {
                String t = tokens.tokenFor(config);
                if (t != null && !t.isEmpty()) req = req.newBuilder().header("Authorization", "Bearer " + t).build();
            }
            return chain.proceed(req);
        }).build();
        this.api = new Retrofit.Builder()
                .baseUrl(config.baseUrl())
                .client(http)
                .addConverterFactory(new ParseGuardConverterFactory(GsonConverterFactory.create(Json.gson())))
                .build()
                .create(NexusApi.class);
    }

    /** Timeouts sized for the contract: a command may hold the response for up to 8 s (then 202). */
    public static OkHttpClient defaultHttpClient() {
        return new OkHttpClient.Builder()
                .followRedirects(false)
                .followSslRedirects(false)
                .connectTimeout(Duration.ofSeconds(5))
                .readTimeout(Duration.ofSeconds(15))
                .writeTimeout(Duration.ofSeconds(10))
                .build();
    }

    public ServerConfig config() {
        return config;
    }

    /** The token for this client's own hub (never another hub's), or null. */
    String ownToken() {
        return tokens.tokenFor(config);
    }

    /** The authenticated OkHttp client for REST calls. */
    public OkHttpClient httpClient() {
        return http;
    }

    /**
     * The client for the realtime socket: same pool and Bearer interceptor, but <b>no read timeout</b>.
     * The REST read timeout (15 s) equals the heartbeat interval, so on a WebSocket it could kill a
     * healthy idle connection between heartbeats; liveness is the job of {@link RealtimeClient}'s
     * heartbeat watchdog instead (2x heartbeatMs, ADR-0004).
     */
    public OkHttpClient webSocketClient() {
        return http.newBuilder().readTimeout(Duration.ZERO).build();
    }

    private static boolean sameHub(HttpUrl home, HttpUrl url) {
        String scheme = url.scheme();
        // OkHttp reports ws/wss upgrade requests as http/https.
        return scheme.equals(home.scheme()) && url.host().equals(home.host()) && url.port() == home.port();
    }

    /** The raw Retrofit interface; pass its calls to {@link #execute(Call)}. */
    public NexusApi api() {
        return api;
    }

    /** Runs a call and maps every failure to {@link NexusApiException} or {@link ConnectivityException}. */
    public <T> T execute(Call<T> call) throws NexusException {
        Response<T> response;
        try {
            response = call.execute();
        } catch (BodyParseException e) {
            throw new NexusApiException(0, NexusApiException.INVALID_RESPONSE,
                    "The server sent a response this app cannot read", null, e.getCause());
        } catch (IOException e) {
            throw new ConnectivityException(e);
        }
        if (response.isSuccessful()) return response.body();
        throw errorFrom(response);
    }

    static NexusApiException errorFrom(Response<?> response) {
        int status = response.code();
        String raw = null;
        try (ResponseBody body = response.errorBody()) {
            if (body != null) raw = body.string();
        } catch (IOException ignored) {
            // The status alone still tells the caller what happened.
        }
        if (raw != null && !raw.isBlank()) {
            try {
                ErrorResponse parsed = Json.gson().fromJson(raw, ErrorResponse.class);
                if (parsed != null && parsed.error != null && parsed.error.code != null) {
                    String message = parsed.error.message != null ? parsed.error.message : "HTTP " + status;
                    return new NexusApiException(status, parsed.error.code, message, parsed.error.details)
                            .retryAfter(retryAfter(response));
                }
            } catch (JsonParseException ignored) {
                // Not the contract shape (e.g. an HTML error page from a proxy): fall through.
            }
        }
        return new NexusApiException(status, NexusApiException.UNKNOWN, "HTTP " + status, null)
                .retryAfter(retryAfter(response));
    }

    /** The {@code retry-after} header in seconds; 0 when absent or not a number of seconds. */
    private static long retryAfter(Response<?> response) {
        String header = response.headers().get("retry-after");
        if (header == null) return 0;
        try {
            return Math.max(0, Long.parseLong(header.trim()));
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    // ---- server ----
    public HealthResponse health() throws NexusException {
        return execute(api.getHealth());
    }

    public ServerInfo serverInfo() throws NexusException {
        return execute(api.getServerInfo());
    }

    // ---- auth ----
    public LoginResponse login(LoginRequest body) throws NexusException {
        return execute(api.login(body));
    }

    public void logout() throws NexusException {
        execute(api.logout());
    }

    public MeResponse me() throws NexusException {
        return execute(api.getMe());
    }

    // ---- accounts (ADR-0008) ----
    /** The client type this app signs in as (ADR-0003: the token comes back in the body). */
    public static final String CLIENT_TYPE = "android";

    /** {@code GET /auth/setup} (public): whether the hub still needs its first admin, and a code. */
    public SetupStatus setupStatus() throws NexusException {
        return execute(api.getSetupStatus());
    }

    /**
     * {@code POST /auth/setup} (public): creates the first admin and signs in. {@code setupCode} is
     * what the person typed (see {@link OneTimeCode#clean}); null or blank omits it. 403 for a
     * wrong or missing code, 409 once an account exists, 429 when rate-limited.
     */
    public LoginResponse completeSetup(String username, String password, String setupCode) throws NexusException {
        SetupRequest body = new SetupRequest();
        body.username = username;
        body.password = password;
        body.clientType = CLIENT_TYPE;
        String code = OneTimeCode.clean(setupCode);
        body.setupCode = code.isEmpty() ? null : code;
        return execute(api.completeSetup(body));
    }

    /** {@code POST /auth/password}: 403 when the current password is wrong; other sessions end. */
    public void changePassword(String currentPassword, String newPassword) throws NexusException {
        ChangePasswordRequest body = new ChangePasswordRequest();
        body.currentPassword = currentPassword;
        body.newPassword = newPassword;
        execute(api.changePassword(body));
    }

    /** {@code GET /auth/sessions}: the caller's active sessions ({@code current} marks this one). */
    public List<SessionSummary> listSessions() throws NexusException {
        SessionList r = execute(api.listSessions());
        return r == null || r.items == null ? List.of() : r.items;
    }

    /** {@code DELETE /auth/sessions/:id}: 404 for an unknown session or someone else's. */
    public void revokeSession(String sessionId) throws NexusException {
        execute(api.revokeSession(sessionId));
    }

    /** {@code POST /auth/sessions/revoke-others}: how many sessions were signed out. */
    public int revokeOtherSessions() throws NexusException {
        RevokeOthersResponse r = execute(api.revokeOtherSessions());
        return r == null || r.revoked == null ? 0 : r.revoked;
    }

    // ---- join, password reset, Google sign-in (ADR-0014, public) ----
    /** Who a join link is for; 410 ({@link NexusApiException#isGone()}) once used or expired. */
    public AccountTokenInfo joinInfo(String token) throws NexusException {
        return execute(api.getJoinInfo(tokenRequest(token)));
    }

    /** Joins by setting a password, and signs in. 410 for a dead link, 429 when rate-limited. */
    public LoginResponse join(String token, String password) throws NexusException {
        CompleteJoinRequest body = new CompleteJoinRequest();
        body.token = token;
        body.password = password;
        body.clientType = CLIENT_TYPE;
        return execute(api.completeJoin(body));
    }

    /** Joins with a Google ID token whose email is the invited one (403 otherwise), and signs in. */
    public LoginResponse joinWithGoogle(String token, String idToken) throws NexusException {
        CompleteJoinRequest body = new CompleteJoinRequest();
        body.token = token;
        body.google = new CompleteJoinRequest.Google();
        body.google.idToken = idToken;
        body.clientType = CLIENT_TYPE;
        return execute(api.completeJoin(body));
    }

    /** Who a password-reset link is for; 410 once used or expired. */
    public AccountTokenInfo resetInfo(String token) throws NexusException {
        return execute(api.getPasswordReset(tokenRequest(token)));
    }

    /** Sets a new password with a reset link; every session of that account ends. */
    public void completeReset(String token, String password) throws NexusException {
        CompletePasswordResetRequest body = new CompletePasswordResetRequest();
        body.token = token;
        body.password = password;
        execute(api.completePasswordReset(body));
    }

    /**
     * {@code POST /auth/google/token}: signs in a linked account. 403 for an email that was not
     * invited or a disabled account, 401 for a token the hub cannot verify.
     */
    public GoogleSignInResponse googleSignIn(String idToken) throws NexusException {
        return googleSignIn(idToken, null);
    }

    /**
     * With the {@code nonce} the ID token carries, an unknown Google account is answered with an
     * offer to create it. Without one (a hub before 2.4.0) neither field is sent.
     */
    public GoogleSignInResponse googleSignIn(String idToken, String nonce) throws NexusException {
        GoogleTokenRequest body = new GoogleTokenRequest();
        body.idToken = idToken;
        body.clientType = CLIENT_TYPE;
        body.nonce = nonce;
        body.offerSignup = nonce == null ? null : Boolean.TRUE;
        return execute(api.googleSignIn(body));
    }

    /** A single-use nonce for the next Google ID token; null from a hub that has none to give. */
    public String googleNonce() throws NexusException {
        try {
            GoogleNonce n = execute(api.googleNonce());
            return n == null ? null : n.nonce;
        } catch (NexusApiException e) {
            if (e.isNotFound()) return null;
            throw e;
        }
    }

    /** Creates the account a sign-up ticket offers, and signs in. 410 once the ticket is no good. */
    public LoginResponse googleSignUp(String ticket, String username, String password) throws NexusException {
        GoogleSignupRequest body = new GoogleSignupRequest();
        body.ticket = ticket;
        body.username = username;
        body.password = password;
        body.clientType = CLIENT_TYPE;
        return execute(api.googleSignUp(body));
    }

    // ---- forgotten password, own email, deleting the account (contract 2.4.0) ----

    /** Always accepted, whether or not an account matches; 409 when the hub cannot send mail. */
    public void forgotPassword(String identifier) throws NexusException {
        ForgotPasswordRequest body = new ForgotPasswordRequest();
        body.identifier = identifier;
        execute(api.forgotPassword(body));
    }

    public void setEmail(String email, String currentPassword) throws NexusException {
        SetEmailRequest body = new SetEmailRequest();
        body.email = email;
        body.currentPassword = currentPassword;
        execute(api.setEmail(body));
    }

    public void resendVerification() throws NexusException {
        execute(api.resendVerification());
    }

    /** 410 for a link that was used, replaced or has expired. */
    public void verifyEmail(String token) throws NexusException {
        execute(api.verifyEmail(tokenRequest(token)));
    }

    /** Give the password, or a fresh Google ID token for an account without one. */
    public void deleteAccount(String currentPassword, String idToken) throws NexusException {
        DeleteAccountRequest body = new DeleteAccountRequest();
        body.currentPassword = currentPassword;
        body.idToken = idToken;
        execute(api.deleteAccount(body));
    }

    private static AccountTokenRequest tokenRequest(String token) {
        AccountTokenRequest body = new AccountTokenRequest();
        body.token = token;
        return body;
    }

    // ---- sign-up (contract 2.3.0, public) ----
    /**
     * {@code POST /auth/signup}: a new account in no network, signed in. 409 with
     * {@code details.reason} setup_required, username_taken or account_limit; 403 when sign-up is
     * off; 429 with {@code retry-after}. Never retried: the password travels once per tap.
     */
    public LoginResponse signup(String username, String password) throws NexusException {
        return signup(username, password, null);
    }

    /** {@code email} (may be null) waits as {@code pendingEmail} until its link is opened. */
    public LoginResponse signup(String username, String password, String email) throws NexusException {
        SignupRequest body = new SignupRequest();
        body.email = email;
        body.username = username;
        body.password = password;
        body.clientType = CLIENT_TYPE;
        return execute(api.signup(body));
    }

    // ---- networks and codes ----
    public List<MyNetwork> listNetworks() throws NexusException {
        NetworkList r = execute(api.listNetworks());
        return r == null || r.items == null ? List.of() : r.items;
    }

    /** {@code hubCode} is what was typed, or null for the hub's owner. The answer's join code is shown once. */
    public CreateNetworkResponse createNetwork(String name, String hubCode) throws NexusException {
        CreateNetworkRequest body = new CreateNetworkRequest();
        body.name = name;
        String code = OneTimeCode.clean(hubCode);
        body.hubCode = code.isEmpty() ? null : code;
        return execute(api.createNetwork(body));
    }

    /** Null leaves a field as it is. */
    public Network updateNetwork(String id, String name, Boolean approveJoins) throws NexusException {
        UpdateNetworkRequest body = new UpdateNetworkRequest();
        body.name = name;
        body.approveJoins = approveJoins;
        return execute(api.updateNetwork(id, body));
    }

    /** {@code typedName} must repeat the network's name; 409 while it has devices. */
    public void deleteNetwork(String id, String typedName) throws NexusException {
        DeleteNetworkRequest body = new DeleteNetworkRequest();
        body.name = typedName;
        execute(api.deleteNetwork(id, body));
    }

    /** Uses nothing; 403 for any code that cannot be used; 429 when tried too often. */
    public JoinPreview previewJoinCode(String code) throws NexusException {
        return execute(api.previewJoinCode(codeRequest(code)));
    }

    public NetworkMembership joinNetwork(String code) throws NexusException {
        return execute(api.joinNetwork(codeRequest(code)));
    }

    private static JoinCodeRequest codeRequest(String typed) {
        JoinCodeRequest body = new JoinCodeRequest();
        body.code = OneTimeCode.clean(typed);
        return body;
    }

    public List<NetworkMember> listNetworkMembers(String networkId) throws NexusException {
        NetworkMemberList r = execute(api.listNetworkMembers(networkId));
        return r == null || r.items == null ? List.of() : r.items;
    }

    /** {@code role}: admin | member; {@code status}: "active" approves. Null leaves it. 409 for the last admin. */
    public NetworkMember updateNetworkMember(String networkId, String userId, String role, String status)
            throws NexusException {
        UpdateNetworkMemberRequest body = new UpdateNetworkMemberRequest();
        body.role = role;
        body.status = status;
        return execute(api.updateNetworkMember(networkId, userId, body));
    }

    /** Remove, turn down, or (with your own id) leave. 409 for the last admin. */
    public void removeNetworkMember(String networkId, String userId) throws NexusException {
        execute(api.removeNetworkMember(networkId, userId));
    }

    /** The usable join code's limits (never the code), or null. */
    public JoinCode joinCode(String networkId) throws NexusException {
        JoinCodeStatus r = execute(api.getJoinCode(networkId));
        return r == null ? null : r.joinCode;
    }

    /** A new join code (10 uses, 7 days), replacing the old; returned this once. */
    public IssuedJoinCode createJoinCode(String networkId) throws NexusException {
        return execute(api.createJoinCode(networkId, new MakeJoinCodeRequest()));
    }

    public void revokeJoinCode(String networkId) throws NexusException {
        execute(api.revokeJoinCode(networkId));
    }

    public List<HubNetwork> listHubNetworks() throws NexusException {
        HubNetworkList r = execute(api.listHubNetworks());
        return r == null || r.items == null ? List.of() : r.items;
    }

    public HubNetwork addHubNetworkAdmin(String networkId, String userId) throws NexusException {
        AddNetworkAdminRequest body = new AddNetworkAdminRequest();
        body.userId = userId;
        return execute(api.addHubNetworkAdmin(networkId, body));
    }

    public List<HubCode> listHubCodes() throws NexusException {
        HubCodeList r = execute(api.listHubCodes());
        return r == null || r.items == null ? List.of() : r.items;
    }

    /** One use, 24 hours; returned this once. */
    public IssuedHubCode createHubCode() throws NexusException {
        return execute(api.createHubCode());
    }

    public void revokeHubCode(String id) throws NexusException {
        execute(api.revokeHubCode(id));
    }

    // ---- users (admin; a member gets 403 FORBIDDEN) ----
    public List<User> listUsers() throws NexusException {
        return userList().items;
    }

    /** The accounts plus how the hub sends mail; {@code items} is never null. */
    public UserList userList() throws NexusException {
        UserList r = execute(api.listUsers());
        if (r == null) r = new UserList();
        if (r.items == null) r.items = List.of();
        return r;
    }

    /**
     * {@code POST /users} without a password (ADR-0014): the account is {@code invited} and gets a
     * join link by email. With mail off, {@code invitation.link} carries the link, this once.
     * 409 for a taken username or email.
     */
    public User inviteUser(String username, String email, String role) throws NexusException {
        return inviteUser(username, email, role, null);
    }

    /** {@code networkId}: the network the person joins; null leaves it to the hub. */
    public User inviteUser(String username, String email, String role, String networkId) throws NexusException {
        CreateUserRequest body = new CreateUserRequest();
        body.username = username;
        body.email = email;
        body.role = role;
        body.networkId = networkId;
        return execute(api.createUser(body));
    }

    /** A new join link; the old one stops working. 409 when there is no open invitation. */
    public User resendInvitation(String userId) throws NexusException {
        return execute(api.resendInvitation(userId));
    }

    /** Removes the account that never joined. */
    public void revokeInvitation(String userId) throws NexusException {
        execute(api.revokeInvitation(userId));
    }

    /** Ends all of the account's sessions. 409 for yourself or the last admin. */
    public User disableUser(String userId) throws NexusException {
        return execute(api.disableUser(userId));
    }

    public User enableUser(String userId) throws NexusException {
        return execute(api.enableUser(userId));
    }

    /** Emails a single-use reset link ({@code link} is set only when mail is off). */
    public AccountLink sendPasswordReset(String userId) throws NexusException {
        return execute(api.sendPasswordReset(userId));
    }

    /** 409 for a taken username; the password rules are the hub's (400 with the reason). */
    public User createUser(String username, String password, String role) throws NexusException {
        CreateUserRequest body = new CreateUserRequest();
        body.username = username;
        body.password = password;
        body.role = role;
        return execute(api.createUser(body));
    }

    /** 409 when this would demote the last admin. */
    public User updateUserRole(String userId, String role) throws NexusException {
        UpdateUserRequest body = new UpdateUserRequest();
        body.role = role;
        return execute(api.updateUser(userId, body));
    }

    /** 409 for yourself or the last admin; the user's sessions end. */
    public void deleteUser(String userId) throws NexusException {
        execute(api.deleteUser(userId));
    }

    /** Sets a new password; every session of that user ends (their sockets close with 4001). */
    public void resetUserPassword(String userId, String newPassword) throws NexusException {
        ResetPasswordRequest body = new ResetPasswordRequest();
        body.newPassword = newPassword;
        execute(api.resetUserPassword(userId, body));
    }

    /** Sets the email of an older account that has none; 409 when the address is taken. */
    public User updateUserEmail(String userId, String email) throws NexusException {
        UpdateUserRequest body = new UpdateUserRequest();
        body.email = email;
        return execute(api.updateUser(userId, body));
    }

    // ---- your own Google link (ADR-0014) ----
    /**
     * 403 when the hub cannot verify the token or the password is wrong, 400 when a password is
     * needed and missing, 409 when that Google account is linked elsewhere. {@code currentPassword}
     * is null for an account without a password.
     */
    public void linkGoogle(String idToken, String currentPassword) throws NexusException {
        LinkGoogleRequest body = new LinkGoogleRequest();
        body.idToken = idToken;
        body.currentPassword = currentPassword;
        execute(api.linkGoogle(body));
    }

    /** 409 for an account without a password, which could then not sign in. */
    public void unlinkGoogle() throws NexusException {
        execute(api.unlinkGoogle());
    }

    // ---- user groups (ADR-0015, admin; a member gets 403) ----
    public List<UserGroup> listUserGroups() throws NexusException {
        UserGroupList r = execute(api.listUserGroups());
        return r == null || r.items == null ? List.of() : r.items;
    }

    /** 409 for a taken name. {@code description} may be null. */
    public UserGroup createUserGroup(String name, String description) throws NexusException {
        return createUserGroup(name, description, null);
    }

    public UserGroup createUserGroup(String name, String description, String networkId) throws NexusException {
        CreateUserGroupRequest body = new CreateUserGroupRequest();
        body.name = name;
        body.description = description;
        body.networkId = networkId;
        return execute(api.createUserGroup(body));
    }

    public UserGroup updateUserGroup(String id, String name, String description) throws NexusException {
        UpdateUserGroupRequest body = new UpdateUserGroupRequest();
        body.name = name;
        body.description = description;
        return execute(api.updateUserGroup(id, body));
    }

    public void deleteUserGroup(String id) throws NexusException {
        execute(api.deleteUserGroup(id));
    }

    public UserGroup setUserGroupMembers(String id, List<String> userIds) throws NexusException {
        SetUserGroupMembersRequest body = new SetUserGroupMembersRequest();
        body.userIds = new ArrayList<>(userIds);
        return execute(api.setUserGroupMembers(id, body));
    }

    /** The device groups this user group may use (replaces the previous grants). */
    public UserGroup setUserGroupGrants(String id, List<String> deviceGroupIds) throws NexusException {
        SetUserGroupGrantsRequest body = new SetUserGroupGrantsRequest();
        body.deviceGroupIds = new ArrayList<>(deviceGroupIds);
        return execute(api.setUserGroupGrants(id, body));
    }

    // ---- real devices over UDP (ADR-0013, admin) ----
    /** The answer carries the device key once: never store or log it. {@code via}: direct | relay. */
    public UdpDeviceCredentials provisionUdpDevice(String name, String type, String via) throws NexusException {
        return provisionUdpDevice(name, type, via, null);
    }

    public UdpDeviceCredentials provisionUdpDevice(String name, String type, String via, String networkId)
            throws NexusException {
        ProvisionUdpDeviceRequest body = new ProvisionUdpDeviceRequest();
        body.name = name;
        body.type = type;
        body.via = via;
        body.networkId = networkId;
        return execute(api.provisionUdpDevice(body));
    }

    /** A new key (the old one stops working); shown once like at provisioning. */
    public UdpDeviceCredentials rotateUdpDeviceKey(String deviceId) throws NexusException {
        return execute(api.rotateUdpDeviceKey(deviceId));
    }

    /** Idempotent: the device cannot connect again until a new key is issued. */
    public void revokeUdpDeviceKey(String deviceId) throws NexusException {
        execute(api.revokeUdpDeviceKey(deviceId));
    }

    // ---- devices ----
    /** {@code GET /devices?include=state}: the realtime snapshot (ADR-0004 step 5). */
    public List<Device> listDevicesWithState() throws NexusException {
        DeviceListResponse r = execute(api.listDevices("state", null, null));
        return r == null || r.items == null ? List.of() : r.items;
    }

    public DeviceListResponse listDevices(String include, String type, String groupId) throws NexusException {
        return execute(api.listDevices(include, type, groupId));
    }

    public Device createDevice(CreateDeviceRequest body) throws NexusException {
        return execute(api.createDevice(body));
    }

    public Device getDevice(String id) throws NexusException {
        return execute(api.getDevice(id));
    }

    public Device updateDevice(String id, UpdateDeviceRequest body) throws NexusException {
        return execute(api.updateDevice(id, body));
    }

    public void deleteDevice(String id) throws NexusException {
        execute(api.deleteDevice(id));
    }

    public DeviceState getDeviceState(String id) throws NexusException {
        return execute(api.getDeviceState(id));
    }

    // ---- commands ----
    /** 200 with the final record, or 202 with {@code status: pending} (result follows over WS). */
    public CommandRecord executeCommand(String deviceId, CommandRequest body) throws NexusException {
        return execute(api.executeCommand(deviceId, body));
    }

    /**
     * One user action (CCR-REV-001): the command gets one fresh idempotency key (unless the caller
     * already set one), and only when no HTTP response arrived (timeout, dropped connection) is it
     * retried automatically, with that same key, up to {@link #COMMAND_ATTEMPTS} attempts in all.
     * The hub runs it at most once. Any HTTP error is final and thrown as is; a 409
     * ({@link NexusApiException#isConflict()}) means the key was already used for a different
     * payload and is never retried.
     */
    public CommandRecord submitCommand(String deviceId, CommandRequest request) throws NexusException {
        CommandRequest body;
        if (request.idempotencyKey == null) {
            body = request.withIdempotencyKey(IdempotencyKeys.newKey());
        } else if (IdempotencyKeys.isValid(request.idempotencyKey)) {
            body = request;
        } else {
            throw new IllegalArgumentException("invalid idempotency key");
        }
        ConnectivityException last = null;
        for (int attempt = 0; attempt < COMMAND_ATTEMPTS; attempt++) {
            try {
                return executeCommand(deviceId, body);
            } catch (ConnectivityException e) {
                last = e; // no response: the hub may or may not have it; the same key makes a retry safe
            }
        }
        throw last;
    }

    public CommandPage listDeviceCommands(String deviceId, Integer limit, String before) throws NexusException {
        return execute(api.listDeviceCommands(deviceId, limit, before));
    }

    public CommandRecord getCommand(String id) throws NexusException {
        return execute(api.getCommand(id));
    }

    // ---- groups ----
    public List<Group> listGroups() throws NexusException {
        GroupListResponse r = execute(api.listGroups());
        return r == null || r.items == null ? List.of() : r.items;
    }

    public Group createGroup(CreateGroupRequest body) throws NexusException {
        return execute(api.createGroup(body));
    }

    public Group updateGroup(String id, UpdateGroupRequest body) throws NexusException {
        return execute(api.updateGroup(id, body));
    }

    public void deleteGroup(String id) throws NexusException {
        execute(api.deleteGroup(id));
    }

    public Group setGroupMembers(String id, SetGroupMembersRequest body) throws NexusException {
        return execute(api.setGroupMembers(id, body));
    }

    /**
     * {@code POST /groups/:id/members} (ADR-0012): moves these devices into the group and leaves its
     * other members alone. 400 for unknown device ids (nothing changes), 404 for an unknown group.
     */
    public GroupMembershipChange addGroupMembers(String groupId, List<String> deviceIds) throws NexusException {
        AddGroupMembersRequest body = new AddGroupMembersRequest();
        body.deviceIds = new ArrayList<>(deviceIds);
        return execute(api.addGroupMembers(groupId, body));
    }

    /** {@code DELETE /groups/:id/members/:deviceId}: the device becomes ungrouped. 404 if it is not a member. */
    public GroupMembershipChange removeGroupMember(String groupId, String deviceId) throws NexusException {
        return execute(api.removeGroupMember(groupId, deviceId));
    }

    /**
     * {@code POST /groups/:id/commands} (ADR-0011): one {@code set} for every member that can write
     * {@code capability}; each member gets its own command. One user action: {@code idempotencyKey}
     * null means a fresh key; the same key is reused only when no HTTP response arrived (up to
     * {@link #COMMAND_ATTEMPTS} attempts), exactly as {@link #submitCommand}. 404 for an unknown
     * group, 422 for an invalid capability or value, 409 when the key was used for a different payload.
     */
    public GroupCommandResponse executeGroupCommand(String groupId, String capability, Object value, String idempotencyKey)
            throws NexusException {
        if (idempotencyKey != null && !IdempotencyKeys.isValid(idempotencyKey)) {
            throw new IllegalArgumentException("invalid idempotency key");
        }
        GroupCommandRequest body = new GroupCommandRequest();
        body.capability = capability;
        body.value = value;
        body.idempotencyKey = idempotencyKey != null ? idempotencyKey : IdempotencyKeys.newKey();
        ConnectivityException last = null;
        for (int attempt = 0; attempt < COMMAND_ATTEMPTS; attempt++) {
            try {
                return execute(api.executeGroupCommand(groupId, body));
            } catch (ConnectivityException e) {
                last = e; // no response: the same key makes the retry safe per device
            }
        }
        throw last;
    }

    // ---- discovery ----
    public CandidateListResponse scanDiscovery(ScanRequest body) throws NexusException {
        return execute(api.scanDiscovery(body));
    }

    public CandidateListResponse listCandidates() throws NexusException {
        return execute(api.listCandidates());
    }

    public Device approveCandidate(String id, ApproveCandidateRequest body) throws NexusException {
        return execute(api.approveCandidate(id, body));
    }

    public void rejectCandidate(String id) throws NexusException {
        execute(api.rejectCandidate(id));
    }

    // ---- events ----
    public EventPage listEvents(Integer limit, String before, String deviceId, String type) throws NexusException {
        return listEvents(limit, before, deviceId, type, null);
    }

    /** {@code groupId}: only events of devices in that group (and moves into or out of it). */
    public EventPage listEvents(Integer limit, String before, String deviceId, String type, String groupId)
            throws NexusException {
        return listEvents(limit, before, deviceId, type, groupId, null);
    }

    /** {@code networkId}: only that network's events; null for everything the caller may see. */
    public EventPage listEvents(
            Integer limit, String before, String deviceId, String type, String groupId, String networkId)
            throws NexusException {
        return execute(api.listEvents(limit, before, deviceId, type, groupId, networkId));
    }

    // ---- simulator ----
    public SimulatorProfileList simulatorProfiles() throws NexusException {
        return execute(api.listSimulatorProfiles());
    }

    public Device setSimulatorConnectivity(String deviceId, boolean online) throws NexusException {
        SimConnectivityRequest body = new SimConnectivityRequest();
        body.online = online;
        return execute(api.setSimulatorConnectivity(deviceId, body));
    }

    /** Thrown (unchecked, so Retrofit surfaces it) when a 2xx body does not parse. */
    static final class BodyParseException extends RuntimeException {
        private static final long serialVersionUID = 1L;

        BodyParseException(Throwable cause) {
            super(cause);
        }
    }

    /**
     * Wraps the Gson converter so parse failures are distinguishable from network failures. Gson's
     * MalformedJsonException is an IOException; rethrown unchanged it would look like connectivity.
     * Retrofit rethrows a genuine socket IOException captured while reading the body before any
     * RuntimeException from the converter, so real network errors still surface as IOExceptions.
     */
    private static final class ParseGuardConverterFactory extends Converter.Factory {
        private final Converter.Factory delegate;

        ParseGuardConverterFactory(Converter.Factory delegate) {
            this.delegate = delegate;
        }

        @Override
        public Converter<ResponseBody, ?> responseBodyConverter(Type type, Annotation[] annotations, Retrofit retrofit) {
            Converter<ResponseBody, ?> inner = delegate.responseBodyConverter(type, annotations, retrofit);
            if (inner == null) return null;
            return body -> {
                try {
                    return inner.convert(body);
                } catch (IOException | RuntimeException e) {
                    throw new BodyParseException(e);
                }
            };
        }

        @Override
        public Converter<?, RequestBody> requestBodyConverter(
                Type type, Annotation[] parameterAnnotations, Annotation[] methodAnnotations, Retrofit retrofit) {
            return delegate.requestBodyConverter(type, parameterAnnotations, methodAnnotations, retrofit);
        }
    }
}
