package com.nexus.core.it;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.nexus.core.ApiClient;
import com.nexus.core.ConnectionState;
import com.nexus.core.DeviceStore;
import com.nexus.core.ExecutorScheduler;
import com.nexus.core.NexusApiException;
import com.nexus.core.RealtimeClient;
import com.nexus.core.ReconnectPolicy;
import com.nexus.core.SyncMonitor;
import com.nexus.core.SyncStatus;
import com.nexus.core.dto.LoginRequest;
import com.nexus.core.dto.LoginResponse;
import com.nexus.core.dto.SessionSummary;
import com.nexus.core.dto.SetupStatus;
import com.nexus.core.dto.User;
import com.nexus.core.testing.Await;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * AND-004 against a REAL, FRESH hub (empty NEXUS_DATA_DIR, no NEXUS_BOOTSTRAP_*): the whole
 * accounts flow of ADR-0008 through :core, as the app does it.
 * <ol>
 *   <li>first-run setup with the code the hub printed (passed as {@code -PnexusSetupCode});</li>
 *   <li>the admin creates a member account with a password; the member signs in;</li>
 *   <li>the member gets 403 on every admin call;</li>
 *   <li>the admin resets the member's password: the member's RealtimeClient is closed with 4001
 *       and the sync indicator says Signed out with the hub's reason.</li>
 * </ol>
 * The hub is used up by this test (it then has accounts), so it runs once per fresh hub.
 */
class AccountsIT {
    private static final Duration REALTIME = Duration.ofSeconds(15);

    private static String password() {
        return "it-" + UUID.randomUUID(); // generated per run (40 characters)
    }

    @Test
    @DisplayName("[FR-AUTH-01][FR-AUTH-04][NFR-SEC-01][FR-UI-07] fresh hub: setup → create member → sign in → member 403 → reset password closes the member's socket with 4001")
    void accountsFlow() throws Exception {
        Hub.requireFresh();
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        String adminName = "owner-" + suffix;
        String memberName = "member-" + suffix;
        String adminPassword = password();
        String memberPassword = password();

        // ---- 1. first-run setup ----
        AtomicReference<String> adminToken = new AtomicReference<>();
        ApiClient admin = Hub.client(adminToken);
        SetupStatus before = admin.setupStatus();
        assertThat(before.needsSetup).as("AccountsIT needs a FRESH hub (no account yet)").isTrue();
        LoginResponse setup = admin.completeSetup(adminName, adminPassword, Hub.SETUP_CODE);
        assertThat(setup.token).isNotBlank();
        assertThat(setup.user.role).isEqualTo("admin");
        assertThat(setup.session.clientType).isEqualTo("android");
        adminToken.set(setup.token);
        assertThat(admin.me().user.username).isEqualTo(adminName);
        assertThat(admin.setupStatus().needsSetup).isFalse();
        NexusApiException again = catchThrowableOfType(NexusApiException.class,
                () -> Hub.client(new AtomicReference<>()).completeSetup("x" + suffix, password(), Hub.SETUP_CODE));
        assertThat(again.isConflict()).as("setup is closed once an account exists").isTrue();
        assertThat(again.userMessage()).contains("already has an account");

        // ---- 2. the admin creates a member with a password; the member signs in ----
        User made = admin.createUser(memberName, memberPassword, "member");
        assertThat(made.status).isEqualTo("active");
        AtomicReference<String> memberToken = new AtomicReference<>();
        ApiClient member = Hub.client(memberToken);
        LoginResponse reg = member.login(LoginRequest.android(memberName, memberPassword));
        assertThat(reg.user.role).isEqualTo("member");
        memberToken.set(reg.token);
        assertThat(member.me().user.role).isEqualTo("member");
        assertThat(admin.listUsers()).extracting(u -> u.username).contains(adminName, memberName);

        // ---- 3. a member gets 403 on every admin call, and stays signed in ----
        String adminId = setup.user.id;
        List<ThrowingCall> adminCalls = List.of(
                member::listUsers,
                () -> member.createUser("x" + suffix, password(), "member"),
                () -> member.updateUserRole(adminId, "member"),
                () -> member.deleteUser(adminId),
                () -> member.resetUserPassword(adminId, password()));
        for (ThrowingCall call : adminCalls) {
            NexusApiException e = catchThrowableOfType(NexusApiException.class, call::run);
            assertThat(e).as("member on an admin route").isNotNull();
            assertThat(e.status()).isEqualTo(403);
            assertThat(e.isForbidden()).isTrue();
        }
        assertThat(member.me().user.username).as("403 did not end the member's session").isEqualTo(memberName);

        // ---- the hub's own rules, shown as its messages ----
        NexusApiException lastAdmin = catchThrowableOfType(NexusApiException.class, () -> admin.updateUserRole(adminId, "member"));
        assertThat(lastAdmin.isConflict()).isTrue();
        assertThat(lastAdmin.userMessage()).isEqualTo("The last admin cannot be demoted");
        NexusApiException self = catchThrowableOfType(NexusApiException.class, () -> admin.deleteUser(adminId));
        assertThat(self.isConflict()).isTrue();
        NexusApiException shortPw = catchThrowableOfType(NexusApiException.class, () -> admin.createUser("y" + suffix, "short", "member"));
        assertThat(shortPw.isValidation()).isTrue();
        assertThat(shortPw.userMessage()).as("the hub's reason reaches the UI").contains("password");

        // ---- own sessions: a second admin session, listed and signed out from the first ----
        AtomicReference<String> secondToken = new AtomicReference<>();
        ApiClient second = Hub.client(secondToken);
        secondToken.set(second.login(LoginRequest.android(adminName, adminPassword)).token);
        List<SessionSummary> sessions = admin.listSessions();
        assertThat(sessions).hasSize(2);
        assertThat(sessions).filteredOn(s -> Boolean.TRUE.equals(s.current)).hasSize(1);
        assertThat(admin.revokeOtherSessions()).isEqualTo(1);
        NexusApiException gone = catchThrowableOfType(NexusApiException.class, second::me);
        assertThat(gone.isUnauthenticated()).isTrue();

        // ---- 4. the member is live; the admin resets their password → 4001 ----
        DeviceStore store = new DeviceStore();
        ExecutorScheduler scheduler = new ExecutorScheduler("it-accounts-timers");
        ExecutorService io = Executors.newSingleThreadExecutor();
        AtomicReference<SyncStatus> sync = new AtomicReference<>();
        AtomicReference<String> reason = new AtomicReference<>();
        SyncMonitor monitor = new SyncMonitor(scheduler, System::currentTimeMillis, sync::set);
        SecureRandom random = new SecureRandom();
        RealtimeClient rt = RealtimeClient.forHub(member, store, new ReconnectPolicy(random::nextDouble), scheduler, io);
        try {
            rt.addListener(monitor);
            rt.addListener(new RealtimeClient.Listener() {
                @Override
                public void onConnectionStateChanged(ConnectionState state) {}

                @Override
                public void onSignedOut(String r) {
                    reason.set(r);
                }
            });
            rt.start();
            Await.until("member realtime online", REALTIME, () -> rt.state() == ConnectionState.ONLINE);
            Await.until("sync Live", REALTIME, () -> sync.get() != null && sync.get().kind == SyncStatus.Kind.LIVE);
            assertThat(sync.get().lastSyncedAtMs).isPositive();

            admin.resetUserPassword(reg.user.id, password());
            Await.until("member socket closed with 4001", REALTIME, () -> rt.state() == ConnectionState.UNAUTHENTICATED);
            assertThat(reason.get()).as("the hub's close reason").isNotBlank();
            Await.until("sync Signed out", REALTIME, () -> sync.get().kind == SyncStatus.Kind.SIGNED_OUT);
            assertThat(sync.get().signedOutReason).isEqualTo(reason.get());
            NexusApiException ended = catchThrowableOfType(NexusApiException.class, member::me);
            assertThat(ended.isUnauthenticated()).isTrue();
            NexusApiException oldPw = catchThrowableOfType(NexusApiException.class,
                    () -> Hub.client(new AtomicReference<>()).login(LoginRequest.android(memberName, memberPassword)));
            assertThat(oldPw.isUnauthenticated()).as("the old password no longer works").isTrue();
        } finally {
            rt.stop();
            scheduler.shutdown();
            io.shutdownNow();
        }

        // ---- clean up what can be cleaned: the member, and the admin's session ----
        admin.deleteUser(reg.user.id);
        assertThat(admin.listUsers()).extracting(u -> u.id).doesNotContain(reg.user.id);
        admin.logout();
    }

    private interface ThrowingCall {
        void run() throws Exception;
    }
}
