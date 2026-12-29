package com.nexus.core.it;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.nexus.core.AccountUrl;
import com.nexus.core.ApiClient;
import com.nexus.core.ConnectionState;
import com.nexus.core.NexusApiException;
import com.nexus.core.RealtimeClient;
import com.nexus.core.dto.CreateDeviceRequest;
import com.nexus.core.dto.CreateGroupRequest;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.LoginResponse;
import com.nexus.core.dto.ServerUdpInfo;
import com.nexus.core.dto.UdpDeviceCredentials;
import com.nexus.core.dto.User;
import com.nexus.core.dto.UserGroup;
import com.nexus.core.present.DeviceForms;
import com.nexus.core.present.ProvisioningString;
import com.nexus.core.testing.Await;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * AND-008 against a REAL hub (ADR-0015, ADR-0013): a member sees only the granted device group,
 * loses it through {@code access.changed}, and an admin provisions a UDP device (no real device
 * here, so it stays waiting for its first hello).
 *
 * <p>Start the hub with an admin ({@code NEXUS_BOOTSTRAP_*}), {@code NEXUS_UDP_PORT=<free port>}
 * and mail either off (the join link is returned) or {@code file} (pass {@code -PnexusDataDir}).
 * One password login; the member signs in by joining.
 */
class AccessIT {
    private static final Duration REALTIME = Duration.ofSeconds(15);

    private static Device addDevice(ApiClient api, String name) throws Exception {
        CreateDeviceRequest r = DeviceForms.fromProfile(api.simulatorProfiles().items.get(0), name);
        return api.createDevice(r);
    }

    private static Group addGroup(ApiClient api, String name, Device member) throws Exception {
        CreateGroupRequest r = new CreateGroupRequest();
        r.name = name;
        r.deviceIds = List.of(member.id);
        return api.createGroup(r);
    }

    /** With the file mail transport the join link is in the hub's {@code outbox/}. */
    private static String mailedLink(String email) {
        String dataDir = System.getProperty("nexus.dataDir", "");
        assertThat(dataDir).as("mail is on: pass -PnexusDataDir=<the hub's data dir>").isNotBlank();
        Pattern link = Pattern.compile("https?://[^\\s\"<>]+/join/[A-Za-z0-9_-]{43}");
        AtomicReference<String> found = new AtomicReference<>();
        Await.until("join mail", REALTIME, () -> {
            try (Stream<Path> files = Files.list(Path.of(dataDir, "outbox"))) {
                for (Path file : files.toList()) {
                    String mail = Files.readString(file, StandardCharsets.ISO_8859_1)
                            .replaceAll("=\r?\n", "").replace("=3D", "="); // quoted-printable
                    Matcher m = link.matcher(mail);
                    if (mail.contains("To: " + email) && m.find()) found.set(m.group());
                }
            } catch (IOException | UncheckedIOException e) {
                return false; // no outbox yet, or a file still being written
            }
            return found.get() != null;
        });
        return found.get();
    }

    @Test
    @DisplayName("[FR-AUTH-01][FR-DEV-01][FR-RT-05][NFR-SEC-01] member sees only the granted devices; revoking prunes them; UDP provisioning")
    void accessAndProvisioning() throws Exception {
        Hub.require();
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        try (Hub.Session admin = Hub.login()) {
            Device shown = addDevice(admin.api, "shown-" + suffix);
            Device other = addDevice(admin.api, "other-" + suffix);
            Group granted = addGroup(admin.api, "granted-" + suffix, shown);
            Group hidden = addGroup(admin.api, "hidden-" + suffix, other);

            String name = "access-" + suffix;
            User invited = admin.api.inviteUser(name, name + "@example.com", "member");
            AtomicReference<String> token = new AtomicReference<>();
            ApiClient memberApi = Hub.client(token);
            String link = invited.invitation.link != null ? invited.invitation.link : mailedLink(invited.email);
            LoginResponse joined = memberApi.join(AccountUrl.parse(link).token(), "it-" + UUID.randomUUID());
            token.set(joined.token);
            // A new hub's "Everyone" shares every device group (D4): this test is about single grants.
            for (UserGroup g : admin.api.listUserGroups())
                if (g.userIds.contains(invited.id))
                    admin.api.setUserGroupMembers(
                            g.id, g.userIds.stream().filter(id -> !id.equals(invited.id)).toList());
            assertThat(memberApi.me().access.deviceGroupIds).isEmpty();

            UserGroup team = admin.api.createUserGroup("team-" + suffix, null);
            admin.api.setUserGroupMembers(team.id, List.of(invited.id));
            admin.api.setUserGroupGrants(team.id, List.of(granted.id));
            assertThat(admin.api.listUserGroups()).extracting(g -> g.id).contains(team.id);

            try (Hub.Session member = new Hub.Session(memberApi, token)) {
                assertThat(memberApi.me().access.admin).isFalse();
                assertThat(memberApi.me().access.deviceGroupIds).containsExactly(granted.id);
                assertThat(memberApi.listDevicesWithState()).extracting(d -> d.id).containsExactly(shown.id);
                assertThat(catchThrowableOfType(NexusApiException.class, () -> memberApi.getDevice(other.id)).isNotFound())
                        .isTrue();
                assertThat(catchThrowableOfType(NexusApiException.class, () -> memberApi.deleteDevice(shown.id)).isForbidden())
                        .isTrue();
                assertThat(catchThrowableOfType(NexusApiException.class, () -> memberApi.listUserGroups()).isForbidden())
                        .isTrue();

                RealtimeClient realtime = member.realtime();
                realtime.start();
                Await.until("member online", REALTIME, () -> realtime.state() == ConnectionState.ONLINE);
                assertThat(member.store.snapshot().devices).extracting(d -> d.id).containsExactly(shown.id);
                assertThat(member.store.snapshot().groups).containsOnlyKeys(granted.id);

                admin.api.setUserGroupGrants(team.id, List.of());
                Await.until("revoked devices leave the store", REALTIME,
                        () -> member.store.snapshot().devices.isEmpty() && member.store.snapshot().groups.isEmpty());

                admin.api.setUserGroupGrants(team.id, List.of(granted.id));
                Await.until("granted again", REALTIME, () -> member.store.snapshot().device(shown.id) != null);
            }

            // ---- a real device (no hardware: provisioning and the waiting state) ----
            ServerUdpInfo udp = admin.api.serverInfo().udp;
            assertThat(udp).as("start the hub with NEXUS_UDP_PORT").isNotNull();
            assertThat(udp.direct).isNotNull();
            UdpDeviceCredentials c = admin.api.provisionUdpDevice("real-" + suffix, "light", "direct");
            assertThat(c.key).isNotBlank();
            assertThat(c.connect.mode).isEqualTo("direct");
            assertThat(c.connect.port).isEqualTo(udp.direct.port);
            assertThat(ProvisioningString.of(c)).startsWith("nxu1:" + c.device.id + ":");
            Device waiting = admin.api.getDevice(c.device.id);
            assertThat(waiting.connection).isEqualTo("udp");
            assertThat(waiting.capabilities).isNullOrEmpty();
            assertThat(admin.api.rotateUdpDeviceKey(c.device.id).key).isNotEqualTo(c.key);
            admin.api.revokeUdpDeviceKey(c.device.id);

            admin.api.deleteUserGroup(team.id);
            admin.api.deleteUser(invited.id);
            for (String id : List.of(shown.id, other.id, c.device.id)) admin.api.deleteDevice(id);
            admin.api.deleteGroup(granted.id);
            admin.api.deleteGroup(hidden.id);
        }
    }
}
