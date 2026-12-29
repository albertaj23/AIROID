package com.nexus.core.it;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.nexus.core.ApiClient;
import com.nexus.core.ConnectionState;
import com.nexus.core.NexusApiException;
import com.nexus.core.RealtimeClient;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.CommandRequest;
import com.nexus.core.dto.CreateDeviceRequest;
import com.nexus.core.dto.CreateGroupRequest;
import com.nexus.core.dto.CreateNetworkResponse;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.LoginResponse;
import com.nexus.core.dto.NetworkMembership;
import com.nexus.core.dto.UserGroup;
import com.nexus.core.present.DeviceForms;
import com.nexus.core.testing.Await;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * AND-009 against a REAL hub with a hub owner ({@code NEXUS_BOOTSTRAP_*}) and sign-up open (the
 * default): sign-up, join by code, control a device, removed, the old code refused.
 */
class NetworksIT {
    private static final Duration REALTIME = Duration.ofSeconds(15);

    @Test
    @DisplayName("[FR-AUTH-01][FR-DEV-03][FR-RT-05][NFR-SEC-01] sign-up, join by code, control a device, removed, old code refused")
    void signUpJoinControlRemoved() throws Exception {
        Hub.require();
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        try (Hub.Session owner = Hub.login()) {
            assertThat(owner.api.setupStatus().signupOpen).isTrue();
            CreateNetworkResponse made = owner.api.createNetwork("it-" + suffix, null); // the owner needs no code
            String network = made.network.id;
            String code = made.joinCode.code;
            CreateDeviceRequest add = DeviceForms.fromProfile(owner.api.simulatorProfiles().items.get(0), "lamp-" + suffix);
            add.networkId = network;
            Device lamp = owner.api.createDevice(add);
            assertThat(lamp.networkId).isEqualTo(network);
            CreateGroupRequest group = new CreateGroupRequest();
            group.name = "room-" + suffix;
            group.deviceIds = List.of(lamp.id);
            group.networkId = network;
            Group room = owner.api.createGroup(group);

            AtomicReference<String> token = new AtomicReference<>();
            ApiClient newbie = Hub.client(token);
            LoginResponse account = newbie.signup("it-" + suffix, "it-" + UUID.randomUUID());
            token.set(account.token);
            assertThat(newbie.me().access.networks).isEmpty();
            assertThat(newbie.listDevicesWithState()).isEmpty();

            // Typed by hand: lower case, no dash.
            String typed = code.replace("-", "").toLowerCase(java.util.Locale.ROOT);
            assertThat(newbie.previewJoinCode(typed).networkName).isEqualTo("it-" + suffix);
            NetworkMembership joined = newbie.joinNetwork(typed);
            assertThat(joined.status).isEqualTo("active");

            UserGroup team = owner.api.createUserGroup("team-" + suffix, null, network);
            owner.api.setUserGroupMembers(team.id, List.of(account.user.id));
            owner.api.setUserGroupGrants(team.id, List.of(room.id));

            try (Hub.Session member = new Hub.Session(newbie, token)) {
                RealtimeClient realtime = member.realtime();
                realtime.start();
                Await.until("member online", REALTIME, () -> realtime.state() == ConnectionState.ONLINE);
                Await.until("sees the lamp", REALTIME, () -> member.store.snapshot().only(network).device(lamp.id) != null);

                CommandRequest toggle = new CommandRequest();
                toggle.type = "set";
                toggle.capability = "power";
                toggle.value = true;
                CommandRecord done = newbie.executeCommand(lamp.id, toggle);
                assertThat(done.status).isEqualTo("succeeded");

                owner.api.removeNetworkMember(network, account.user.id);
                Await.until("removed: its devices leave at once", REALTIME,
                        () -> member.store.snapshot().devices.isEmpty() && member.store.snapshot().groups.isEmpty());
                assertThat(newbie.me().access.networks).isEmpty();

                NexusApiException refused = catchThrowableOfType(NexusApiException.class, () -> newbie.joinNetwork(typed));
                assertThat(refused.isForbidden()).as("removal cancelled the code").isTrue();
                NexusApiException wrong =
                        catchThrowableOfType(NexusApiException.class, () -> newbie.previewJoinCode("ZZZZZ-ZZZZZ"));
                assertThat(wrong.getMessage()).isEqualTo(refused.getMessage());
            }

            owner.api.deleteUser(account.user.id);
            owner.api.deleteUserGroup(team.id);
            owner.api.deleteDevice(lamp.id);
            owner.api.deleteGroup(room.id);
            owner.api.deleteNetwork(network, "it-" + suffix);
        }
    }
}
