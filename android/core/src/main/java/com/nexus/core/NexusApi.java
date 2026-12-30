package com.nexus.core;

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
import com.nexus.core.dto.HubCodeList;
import com.nexus.core.dto.HubNetwork;
import com.nexus.core.dto.HubNetworkList;
import com.nexus.core.dto.IssuedHubCode;
import com.nexus.core.dto.IssuedJoinCode;
import com.nexus.core.dto.JoinCodeRequest;
import com.nexus.core.dto.JoinCodeStatus;
import com.nexus.core.dto.JoinPreview;
import com.nexus.core.dto.MakeJoinCodeRequest;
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
import com.nexus.core.dto.LinkGoogleResponse;
import com.nexus.core.dto.LinkGoogleRequest;
import com.nexus.core.dto.CreateUserGroupRequest;
import com.nexus.core.dto.AccountLink;
import com.nexus.core.dto.AccountTokenInfo;
import com.nexus.core.dto.AccountTokenRequest;
import com.nexus.core.dto.CompleteJoinRequest;
import com.nexus.core.dto.CompletePasswordResetRequest;
import com.nexus.core.dto.GoogleTokenRequest;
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
import com.nexus.core.dto.EventPage;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.GroupCommandRequest;
import com.nexus.core.dto.GroupCommandResponse;
import com.nexus.core.dto.GroupListResponse;
import com.nexus.core.dto.GroupMembershipChange;
import com.nexus.core.dto.HealthResponse;
import com.nexus.core.dto.LoginRequest;
import com.nexus.core.dto.LoginResponse;
import com.nexus.core.dto.MeResponse;
import com.nexus.core.dto.ResetPasswordRequest;
import com.nexus.core.dto.RevokeOthersResponse;
import com.nexus.core.dto.ScanRequest;
import com.nexus.core.dto.ServerInfo;
import com.nexus.core.dto.SessionList;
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
import retrofit2.Call;
import retrofit2.http.Body;
import retrofit2.http.DELETE;
import retrofit2.http.GET;
import retrofit2.http.HTTP;
import retrofit2.http.HTTP;
import retrofit2.http.PATCH;
import retrofit2.http.POST;
import retrofit2.http.PUT;
import retrofit2.http.Path;
import retrofit2.http.Query;

/**
 * The REST operations of {@code contracts/src/api.ts} this client uses, relative to
 * {@link ServerConfig#baseUrl()}. Method names are the contract operationIds. Null query
 * parameters are omitted.
 * Use {@link ApiClient} rather than this interface directly: it maps errors to checked exceptions.
 */
public interface NexusApi {
    // ---- server ----
    @GET("health")
    Call<HealthResponse> getHealth();

    @GET("server/info")
    Call<ServerInfo> getServerInfo();

    // ---- auth ----
    @POST("auth/login")
    Call<LoginResponse> login(@Body LoginRequest body);

    @POST("auth/logout")
    Call<Void> logout();

    @GET("auth/me")
    Call<MeResponse> getMe();

    // ---- accounts (ADR-0008) ----
    @GET("auth/setup")
    Call<SetupStatus> getSetupStatus();

    @POST("auth/setup")
    Call<LoginResponse> completeSetup(@Body SetupRequest body);

    @POST("auth/password")
    Call<Void> changePassword(@Body ChangePasswordRequest body);

    @GET("auth/sessions")
    Call<SessionList> listSessions();

    @DELETE("auth/sessions/{id}")
    Call<Void> revokeSession(@Path("id") String id);

    @POST("auth/sessions/revoke-others")
    Call<RevokeOthersResponse> revokeOtherSessions();

    // ---- sign-up (contract 2.3.0, public) ----
    @POST("auth/signup")
    Call<LoginResponse> signup(@Body SignupRequest body);

    // ---- forgotten password, own email, deleting the account, Google sign-up (contract 2.4.0) ----
    @POST("auth/forgot")
    Call<Void> forgotPassword(@Body ForgotPasswordRequest body);

    @POST("auth/email")
    Call<Void> setEmail(@Body SetEmailRequest body);

    @POST("auth/email/resend")
    Call<Void> resendVerification();

    @POST("auth/email/verify")
    Call<Void> verifyEmail(@Body AccountTokenRequest body);

    @HTTP(method = "DELETE", path = "auth/me", hasBody = true)
    Call<Void> deleteAccount(@Body DeleteAccountRequest body);

    @POST("auth/google/nonce")
    Call<GoogleNonce> googleNonce();

    @POST("auth/google/signup")
    Call<LoginResponse> googleSignUp(@Body GoogleSignupRequest body);

    // ---- networks and codes (contract 2.2.0, 2.3.0) ----
    @GET("networks")
    Call<NetworkList> listNetworks();

    @POST("networks")
    Call<CreateNetworkResponse> createNetwork(@Body CreateNetworkRequest body);

    @PATCH("networks/{id}")
    Call<Network> updateNetwork(@Path("id") String id, @Body UpdateNetworkRequest body);

    @HTTP(method = "DELETE", path = "networks/{id}", hasBody = true)
    Call<Void> deleteNetwork(@Path("id") String id, @Body DeleteNetworkRequest body);

    @POST("networks/join/preview")
    Call<JoinPreview> previewJoinCode(@Body JoinCodeRequest body);

    @POST("networks/join")
    Call<NetworkMembership> joinNetwork(@Body JoinCodeRequest body);

    @GET("networks/{id}/members")
    Call<NetworkMemberList> listNetworkMembers(@Path("id") String id);

    @PATCH("networks/{id}/members/{userId}")
    Call<NetworkMember> updateNetworkMember(
            @Path("id") String id, @Path("userId") String userId, @Body UpdateNetworkMemberRequest body);

    @DELETE("networks/{id}/members/{userId}")
    Call<Void> removeNetworkMember(@Path("id") String id, @Path("userId") String userId);

    @GET("networks/{id}/join-code")
    Call<JoinCodeStatus> getJoinCode(@Path("id") String id);

    @POST("networks/{id}/join-code")
    Call<IssuedJoinCode> createJoinCode(@Path("id") String id, @Body MakeJoinCodeRequest body);

    @DELETE("networks/{id}/join-code")
    Call<Void> revokeJoinCode(@Path("id") String id);

    @GET("hub/networks")
    Call<HubNetworkList> listHubNetworks();

    @POST("hub/networks/{id}/admins")
    Call<HubNetwork> addHubNetworkAdmin(@Path("id") String id, @Body AddNetworkAdminRequest body);

    @GET("hub/codes")
    Call<HubCodeList> listHubCodes();

    @POST("hub/codes")
    Call<IssuedHubCode> createHubCode();

    @DELETE("hub/codes/{id}")
    Call<Void> revokeHubCode(@Path("id") String id);

    // ---- users (admin; a member gets 403) ----
    @GET("users")
    Call<UserList> listUsers();

    @POST("users")
    Call<User> createUser(@Body CreateUserRequest body);

    @PATCH("users/{id}")
    Call<User> updateUser(@Path("id") String id, @Body UpdateUserRequest body);

    @DELETE("users/{id}")
    Call<Void> deleteUser(@Path("id") String id);

    @POST("users/{id}/password")
    Call<Void> resetUserPassword(@Path("id") String id, @Body ResetPasswordRequest body);

    // ---- invitations and account states (ADR-0014, admin) ----
    @POST("users/{id}/invitation")
    Call<User> resendInvitation(@Path("id") String id);

    @DELETE("users/{id}/invitation")
    Call<Void> revokeInvitation(@Path("id") String id);

    @POST("users/{id}/disable")
    Call<User> disableUser(@Path("id") String id);

    @POST("users/{id}/enable")
    Call<User> enableUser(@Path("id") String id);

    @POST("users/{id}/password-reset")
    Call<AccountLink> sendPasswordReset(@Path("id") String id);

    // ---- join, password reset and Google sign-in (ADR-0014, public) ----
    @POST("auth/join/info")
    Call<AccountTokenInfo> getJoinInfo(@Body AccountTokenRequest body);

    @POST("auth/join")
    Call<LoginResponse> completeJoin(@Body CompleteJoinRequest body);

    @POST("auth/reset/info")
    Call<AccountTokenInfo> getPasswordReset(@Body AccountTokenRequest body);

    @POST("auth/reset")
    Call<Void> completePasswordReset(@Body CompletePasswordResetRequest body);

    @POST("auth/google/token")
    Call<GoogleSignInResponse> googleSignIn(@Body GoogleTokenRequest body);

    // ---- your own Google link (ADR-0014) ----
    @POST("auth/google/link")
    Call<LinkGoogleResponse> linkGoogle(@Body LinkGoogleRequest body);

    @DELETE("auth/google/link")
    Call<Void> unlinkGoogle();

    // ---- user groups (ADR-0015, admin) ----
    @GET("user-groups")
    Call<UserGroupList> listUserGroups();

    @POST("user-groups")
    Call<UserGroup> createUserGroup(@Body CreateUserGroupRequest body);

    @PATCH("user-groups/{id}")
    Call<UserGroup> updateUserGroup(@Path("id") String id, @Body UpdateUserGroupRequest body);

    @DELETE("user-groups/{id}")
    Call<Void> deleteUserGroup(@Path("id") String id);

    @PUT("user-groups/{id}/members")
    Call<UserGroup> setUserGroupMembers(@Path("id") String id, @Body SetUserGroupMembersRequest body);

    @PUT("user-groups/{id}/grants")
    Call<UserGroup> setUserGroupGrants(@Path("id") String id, @Body SetUserGroupGrantsRequest body);

    // ---- real devices over UDP (ADR-0013, admin) ----
    @POST("devices/udp/provision")
    Call<UdpDeviceCredentials> provisionUdpDevice(@Body ProvisionUdpDeviceRequest body);

    @POST("devices/{id}/udp/rotate-key")
    Call<UdpDeviceCredentials> rotateUdpDeviceKey(@Path("id") String id);

    @DELETE("devices/{id}/udp/key")
    Call<Void> revokeUdpDeviceKey(@Path("id") String id);

    // ---- devices ----
    @GET("devices")
    Call<DeviceListResponse> listDevices(
            @Query("include") String include, @Query("type") String type, @Query("groupId") String groupId);

    @POST("devices")
    Call<Device> createDevice(@Body CreateDeviceRequest body);

    @GET("devices/{id}")
    Call<Device> getDevice(@Path("id") String id);

    @PATCH("devices/{id}")
    Call<Device> updateDevice(@Path("id") String id, @Body UpdateDeviceRequest body);

    @DELETE("devices/{id}")
    Call<Void> deleteDevice(@Path("id") String id);

    @GET("devices/{id}/state")
    Call<DeviceState> getDeviceState(@Path("id") String id);

    // ---- commands ----
    @POST("devices/{id}/commands")
    Call<CommandRecord> executeCommand(@Path("id") String id, @Body CommandRequest body);

    @GET("devices/{id}/commands")
    Call<CommandPage> listDeviceCommands(
            @Path("id") String id, @Query("limit") Integer limit, @Query("before") String before);

    @GET("commands/{id}")
    Call<CommandRecord> getCommand(@Path("id") String id);

    // ---- groups ----
    @GET("groups")
    Call<GroupListResponse> listGroups();

    @POST("groups")
    Call<Group> createGroup(@Body CreateGroupRequest body);

    @PATCH("groups/{id}")
    Call<Group> updateGroup(@Path("id") String id, @Body UpdateGroupRequest body);

    @DELETE("groups/{id}")
    Call<Void> deleteGroup(@Path("id") String id);

    @PUT("groups/{id}/members")
    Call<Group> setGroupMembers(@Path("id") String id, @Body SetGroupMembersRequest body);

    /** Adds devices to the group, moving them if needed (ADR-0012). */
    @POST("groups/{id}/members")
    Call<GroupMembershipChange> addGroupMembers(@Path("id") String id, @Body AddGroupMembersRequest body);

    @DELETE("groups/{id}/members/{deviceId}")
    Call<GroupMembershipChange> removeGroupMember(@Path("id") String id, @Path("deviceId") String deviceId);

    /** 202 with one item per member (ADR-0011): submitted (with its pending command) or skipped (with a reason). */
    @POST("groups/{id}/commands")
    Call<GroupCommandResponse> executeGroupCommand(@Path("id") String id, @Body GroupCommandRequest body);

    // ---- discovery ----
    @POST("discovery/scan")
    Call<CandidateListResponse> scanDiscovery(@Body ScanRequest body);

    @GET("discovery/candidates")
    Call<CandidateListResponse> listCandidates();

    @POST("discovery/candidates/{id}/approve")
    Call<Device> approveCandidate(@Path("id") String id, @Body ApproveCandidateRequest body);

    @POST("discovery/candidates/{id}/reject")
    Call<Void> rejectCandidate(@Path("id") String id);

    // ---- events ----
    @GET("events")
    Call<EventPage> listEvents(
            @Query("limit") Integer limit,
            @Query("before") String before,
            @Query("deviceId") String deviceId,
            @Query("type") String type,
            @Query("groupId") String groupId,
            @Query("networkId") String networkId);

    // ---- simulator ----
    @GET("simulator/profiles")
    Call<SimulatorProfileList> listSimulatorProfiles();

    @POST("simulator/devices/{id}/connectivity")
    Call<Device> setSimulatorConnectivity(@Path("id") String id, @Body SimConnectivityRequest body);
}
