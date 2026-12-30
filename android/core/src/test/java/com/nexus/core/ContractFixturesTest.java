package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.reflect.TypeToken;
import com.nexus.core.dto.DeleteAccountRequest;
import com.nexus.core.dto.ForgotPasswordRequest;
import com.nexus.core.dto.GoogleNonce;
import com.nexus.core.dto.GoogleSignupInfoRequest;
import com.nexus.core.dto.GoogleSignupOffer;
import com.nexus.core.dto.GoogleSignupRequest;
import com.nexus.core.dto.GoogleSignupRequired;
import com.nexus.core.dto.SetEmailRequest;
import com.nexus.core.dto.*;
import com.nexus.core.ws.ClientMessage;
import com.nexus.core.ws.ServerMessage;
import java.io.IOException;
import java.lang.reflect.Type;
import java.math.BigDecimal;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Stream;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

/**
 * A-005 / gate G5: every golden fixture in contracts/fixtures/valid deserializes into the Java DTOs
 * and serializes back to equivalent JSON. New contract schemas fail here until a DTO maps them.
 */
class ContractFixturesTest {
    private static final Type MAP = new TypeToken<Map<String, Object>>() {}.getType();
    private static final Map<String, Type> TYPES = new HashMap<>();

    static {
        TYPES.put("ErrorBody", ErrorBody.class);
        TYPES.put("ErrorResponse", ErrorResponse.class);
        for (String c : List.of("Capability", "BooleanCapability", "IntegerCapability", "NumberCapability", "EnumCapability", "StringCapability")) {
            TYPES.put(c, Capability.class);
        }
        TYPES.put("StateMap", MAP);
        TYPES.put("Metadata", MAP);
        TYPES.put("AdapterConfig", MAP);
        TYPES.put("DeviceState", DeviceState.class);
        TYPES.put("Device", Device.class);
        TYPES.put("DeviceListResponse", DeviceListResponse.class);
        TYPES.put("CreateDeviceRequest", CreateDeviceRequest.class);
        TYPES.put("UpdateDeviceRequest", UpdateDeviceRequest.class);
        for (String c : List.of("CommandRequest", "SetCommand", "ToggleCommand")) TYPES.put(c, CommandRequest.class);
        TYPES.put("CommandRecord", CommandRecord.class);
        TYPES.put("CommandPage", CommandPage.class);
        TYPES.put("LoginRequest", LoginRequest.class);
        TYPES.put("User", User.class);
        TYPES.put("SessionInfo", SessionInfo.class);
        TYPES.put("LoginResponse", LoginResponse.class);
        TYPES.put("MeResponse", MeResponse.class);
        TYPES.put("SessionSummary", SessionSummary.class);
        TYPES.put("SessionList", SessionList.class);
        TYPES.put("RevokeOthersResponse", RevokeOthersResponse.class);
        TYPES.put("SetupStatus", SetupStatus.class);
        TYPES.put("SetupRequest", SetupRequest.class);
        TYPES.put("ChangePasswordRequest", ChangePasswordRequest.class);
        TYPES.put("UserList", UserList.class);
        TYPES.put("CreateUserRequest", CreateUserRequest.class);
        TYPES.put("UpdateUserRequest", UpdateUserRequest.class);
        TYPES.put("ResetPasswordRequest", ResetPasswordRequest.class);
        TYPES.put("AccountLink", AccountLink.class);
        TYPES.put("MailStatus", MailStatus.class);
        TYPES.put("AccountTokenRequest", AccountTokenRequest.class);
        TYPES.put("AccountTokenInfo", AccountTokenInfo.class);
        TYPES.put("CompleteJoinRequest", CompleteJoinRequest.class);
        TYPES.put("CompletePasswordResetRequest", CompletePasswordResetRequest.class);
        TYPES.put("GoogleTokenRequest", GoogleTokenRequest.class);
        TYPES.put("LinkGoogleRequest", LinkGoogleRequest.class);
        TYPES.put("LinkGoogleResponse", LinkGoogleResponse.class);
        TYPES.put("GoogleConfig", GoogleConfig.class);
        TYPES.put("GoogleAccountStatus", GoogleAccountStatus.class);
        TYPES.put("AccountEvent", AccountEvent.class);
        TYPES.put("AccountEventPage", AccountEventPage.class);
        TYPES.put("Access", Access.class);
        TYPES.put("UserGroup", UserGroup.class);
        TYPES.put("UserGroupList", UserGroupList.class);
        TYPES.put("CreateUserGroupRequest", CreateUserGroupRequest.class);
        TYPES.put("UpdateUserGroupRequest", UpdateUserGroupRequest.class);
        TYPES.put("SetUserGroupMembersRequest", SetUserGroupMembersRequest.class);
        TYPES.put("SetUserGroupGrantsRequest", SetUserGroupGrantsRequest.class);
        TYPES.put("Group", Group.class);
        TYPES.put("GroupListResponse", GroupListResponse.class);
        TYPES.put("CreateGroupRequest", CreateGroupRequest.class);
        TYPES.put("UpdateGroupRequest", UpdateGroupRequest.class);
        TYPES.put("SetGroupMembersRequest", SetGroupMembersRequest.class);
        TYPES.put("AddGroupMembersRequest", AddGroupMembersRequest.class);
        TYPES.put("MovedDevice", MovedDevice.class);
        TYPES.put("GroupMembershipChange", GroupMembershipChange.class);
        TYPES.put("GroupCommandRequest", GroupCommandRequest.class);
        TYPES.put("GroupCommandItem", GroupCommandItem.class);
        TYPES.put("GroupCommandResponse", GroupCommandResponse.class);
        TYPES.put("DiscoveryCandidate", DiscoveryCandidate.class);
        TYPES.put("CandidateListResponse", CandidateListResponse.class);
        TYPES.put("ScanRequest", ScanRequest.class);
        TYPES.put("ApproveCandidateRequest", ApproveCandidateRequest.class);
        TYPES.put("EventRecord", EventRecord.class);
        TYPES.put("EventPage", EventPage.class);
        TYPES.put("ProvisionUdpDeviceRequest", ProvisionUdpDeviceRequest.class);
        TYPES.put("UdpDeviceCredentials", UdpDeviceCredentials.class);
        TYPES.put("UdpConnect", UdpConnect.class);
        TYPES.put("UdpEndpoint", UdpEndpoint.class);
        TYPES.put("UdpRelayEndpoint", UdpRelayEndpoint.class);
        TYPES.put("ServerUdpInfo", ServerUdpInfo.class);
        TYPES.put("HealthResponse", HealthResponse.class);
        TYPES.put("ServerInfo", ServerInfo.class);
        TYPES.put("SimulatorProfile", SimulatorProfile.class);
        TYPES.put("SimulatorProfileList", SimulatorProfileList.class);
        TYPES.put("SimConnectivityRequest", SimConnectivityRequest.class);
        TYPES.put("Network", Network.class);
        TYPES.put("MyNetwork", MyNetwork.class);
        TYPES.put("NetworkList", NetworkList.class);
        TYPES.put("NetworkMembership", NetworkMembership.class);
        TYPES.put("CreateNetworkRequest", CreateNetworkRequest.class);
        TYPES.put("CreateNetworkResponse", CreateNetworkResponse.class);
        TYPES.put("UpdateNetworkRequest", UpdateNetworkRequest.class);
        TYPES.put("DeleteNetworkRequest", DeleteNetworkRequest.class);
        TYPES.put("NetworkMember", NetworkMember.class);
        TYPES.put("NetworkMemberList", NetworkMemberList.class);
        TYPES.put("UpdateNetworkMemberRequest", UpdateNetworkMemberRequest.class);
        TYPES.put("HubNetwork", HubNetwork.class);
        TYPES.put("HubNetworkList", HubNetworkList.class);
        TYPES.put("AddNetworkAdminRequest", AddNetworkAdminRequest.class);
        TYPES.put("SignupRequest", SignupRequest.class);
        TYPES.put("JoinCodeRequest", JoinCodeRequest.class);
        TYPES.put("JoinPreview", JoinPreview.class);
        TYPES.put("JoinCode", JoinCode.class);
        TYPES.put("JoinCodeStatus", JoinCodeStatus.class);
        TYPES.put("IssuedJoinCode", IssuedJoinCode.class);
        TYPES.put("MakeJoinCodeRequest", MakeJoinCodeRequest.class);
        TYPES.put("HubCode", HubCode.class);
        TYPES.put("HubCodeList", HubCodeList.class);
        TYPES.put("IssuedHubCode", IssuedHubCode.class);
        for (String c : List.of("ServerMessage", "ServerHello", "ServerStatusMessage", "DeviceUpdatedMessage", "DeviceStatusMessage",
                "DeviceCreatedMessage", "DeviceChangedMessage", "DeviceDeletedMessage", "GroupChangedMessage", "CommandResultMessage", "AccessChangedMessage", "PongMessage")) {
            TYPES.put(c, ServerMessage.class);
        }
        for (String c : List.of("ClientMessage", "ClientSubscribe", "ClientPing")) TYPES.put(c, ClientMessage.class);
        TYPES.put("ForgotPasswordRequest", ForgotPasswordRequest.class);
        TYPES.put("SetEmailRequest", SetEmailRequest.class);
        TYPES.put("DeleteAccountRequest", DeleteAccountRequest.class);
        TYPES.put("GoogleNonce", GoogleNonce.class);
        TYPES.put("GoogleSignupOffer", GoogleSignupOffer.class);
        TYPES.put("GoogleSignupRequired", GoogleSignupRequired.class);
        TYPES.put("GoogleSignupInfoRequest", GoogleSignupInfoRequest.class);
        TYPES.put("GoogleSignupRequest", GoogleSignupRequest.class);
        // Contract 2.4.0 schemas the app does not use yet.
        for (String c : List.of("Actor", "AcceptedResponse", "Bridge", "BridgeList", "CreateBridgeRequest", "IssuedBridge")) {
            TYPES.put(c, MAP);
        }
    }

    /**
     * 2.4.0 fixtures of older schemas with fields the DTOs do not have yet (AND-011). Until
     * then the app must read them and ignore what it does not know, as a 2.3.0 app does.
     */
    private static final Set<String> AHEAD_OF_APP = Set.of(
            "Network.viewers.json", "MyNetwork.viewers.json",
            "NetworkMember.viewer.json", "UpdateNetworkRequest.viewers.json",
            "UpdateNetworkMemberRequest.viewer.json", "EventRecord.viewer.json", "CommandRecord.viewer.json");

    static Stream<Path> validFixtures() throws IOException, URISyntaxException {
        URL dir = ContractFixturesTest.class.getClassLoader().getResource("valid");
        Objects.requireNonNull(dir, "contracts/fixtures/valid is not on the test classpath");
        try (Stream<Path> s = Files.list(Path.of(dir.toURI()))) {
            return s.filter(p -> p.toString().endsWith(".json")).sorted().toList().stream();
        }
    }

    private static String schemaId(Path p) {
        return p.getFileName().toString().split("\\.")[0];
    }

    @Test
    @DisplayName("[NFR-MAINT-03] every contract fixture schema has a Java DTO")
    void everySchemaIsMapped() throws Exception {
        List<String> missing = new ArrayList<>();
        validFixtures().map(ContractFixturesTest::schemaId).distinct().filter(id -> !TYPES.containsKey(id)).forEach(missing::add);
        assertThat(missing).as("schemas without a DTO mapping").isEmpty();
        assertThat(validFixtures().count()).isGreaterThan(50);
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("validFixtures")
    @DisplayName("[NFR-MAINT-03] fixture round-trips through the DTOs")
    void roundTrips(Path file) throws IOException {
        String json = Files.readString(file, StandardCharsets.UTF_8);
        JsonElement original = JsonParser.parseString(json);
        Type type = TYPES.get(schemaId(file));
        Object dto = Json.gson().fromJson(json, type);
        JsonElement back = Json.gson().toJsonTree(dto);
        if (AHEAD_OF_APP.contains(file.getFileName().toString())) {
            // Everything the DTO keeps is unchanged; only unknown members may be missing.
            var sent = original.getAsJsonObject();
            var kept = back.getAsJsonObject();
            assertThat(kept.keySet()).isSubsetOf(sent.keySet());
            for (String k : kept.keySet()) assertThat(jsonEquals(sent.get(k), kept.get(k))).as("%s.%s", file.getFileName(), k).isTrue();
        } else {
            assertThat(jsonEquals(original, back)).as("%s\n original: %s\n back:     %s", file.getFileName(), original, back).isTrue();
        }

        if (dto instanceof ServerMessage msg) {
            Class<?> payload = ServerMessage.payloadClass(msg.type);
            assertThat(payload).as("payload class for %s", msg.type).isNotNull();
            JsonElement data = Json.gson().toJsonTree(msg.dataAs(payload));
            assertThat(jsonEquals(original.getAsJsonObject().get("data"), data)).as("%s typed data\n back: %s", file.getFileName(), data).isTrue();
        }
    }

    @Test
    @DisplayName("[FR-RT-01] client message builders match the contract fixtures")
    void clientBuilders() throws IOException {
        JsonObject all = Json.gson().toJsonTree(ClientMessage.subscribeAll()).getAsJsonObject();
        assertThat(all.get("type").getAsString()).isEqualTo("client:subscribe");
        assertThat(all.getAsJsonObject("data").get("scope").getAsString()).isEqualTo("all");
        JsonObject ping = Json.gson().toJsonTree(ClientMessage.ping(null)).getAsJsonObject();
        assertThat(ping.toString()).isEqualTo("{\"type\":\"client:ping\",\"data\":{}}");
        JsonObject toggle = Json.gson().toJsonTree(CommandRequest.toggle("power")).getAsJsonObject();
        assertThat(toggle.toString()).isEqualTo("{\"type\":\"toggle\",\"capability\":\"power\"}");
    }

    /** Structural JSON equality where numbers compare by value (0 == 0.0). */
    static boolean jsonEquals(JsonElement a, JsonElement b) {
        if (a == null || a.isJsonNull()) return b == null || b.isJsonNull();
        if (b == null || b.isJsonNull()) return false;
        if (a.isJsonPrimitive() && b.isJsonPrimitive()) {
            var pa = a.getAsJsonPrimitive();
            var pb = b.getAsJsonPrimitive();
            if (pa.isNumber() && pb.isNumber()) {
                return new BigDecimal(pa.getAsString()).compareTo(new BigDecimal(pb.getAsString())) == 0;
            }
            return pa.equals(pb);
        }
        if (a.isJsonArray() && b.isJsonArray()) {
            var xa = a.getAsJsonArray();
            var xb = b.getAsJsonArray();
            if (xa.size() != xb.size()) return false;
            for (int i = 0; i < xa.size(); i++) if (!jsonEquals(xa.get(i), xb.get(i))) return false;
            return true;
        }
        if (a.isJsonObject() && b.isJsonObject()) {
            var oa = a.getAsJsonObject();
            var ob = b.getAsJsonObject();
            if (!oa.keySet().equals(ob.keySet())) return false;
            for (String k : oa.keySet()) if (!jsonEquals(oa.get(k), ob.get(k))) return false;
            return true;
        }
        return false;
    }
}
