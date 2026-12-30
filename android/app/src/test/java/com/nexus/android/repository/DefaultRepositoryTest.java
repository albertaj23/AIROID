package com.nexus.android.repository;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.Context;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.nexus.android.testing.TestData;
import com.nexus.core.ConnectionState;
import com.nexus.core.Json;
import com.nexus.core.NexusApiException;
import com.nexus.core.ServerConfig;
import com.nexus.core.dto.CommandRequest;
import com.nexus.core.dto.CreateDeviceRequest;
import java.util.HashMap;
import java.util.Map;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import mockwebserver3.Dispatcher;
import mockwebserver3.MockResponse;
import mockwebserver3.MockWebServer;
import mockwebserver3.RecordedRequest;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/** The production repository against MockWebServer (REST only; realtime is covered in :core). */
@RunWith(AndroidJUnit4.class)
public class DefaultRepositoryTest {
    /** Per-hub in-memory tokens; {@code token} is the configured hub's, for the AND-002 assertions. */
    private final class MemoryTokens implements TokenStore {
        final Map<String, String> byHub = new HashMap<>();
        String token;
        String migratedFor = "never called";

        @Override public String load(String hub) { return byHub.get(hub); }

        @Override public void save(String hub, String t) { byHub.put(hub, t); sync(); }

        @Override public void clear(String hub) { byHub.remove(hub); sync(); }

        @Override public void migrateLegacy(String hub) { migratedFor = hub; }

        void sync() { token = repo == null || repo.server() == null ? null : byHub.get(repo.server().hubKey()); }
    }

    /** The repository's wall clock in these tests. */
    private static final long SYNC_CLOCK = 1_234_567L;
    private MockWebServer server;
    private final MemoryTokens tokens = new MemoryTokens();
    private final List<RecordedRequest> requests = new CopyOnWriteArrayList<>();
    private final String issuedToken = "test-" + UUID.randomUUID();
    private volatile int devicesStatus = 200;
    private volatile MockResponse deleteAnswer;
    /** The member's access lost: the hub lists nothing any more. */
    private volatile boolean hidden;
    private DefaultRepository repo;
    private volatile WsServer wsServer;
    /**
     * A thread of its own, as in the app. Run in place, this work would call the repository while the
     * realtime client holds its lock, and deadlock with a sign-out on the test's thread.
     */
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    /** While set, {@code /auth/me} answers only after it opens. */
    private volatile CountDownLatch meGate;
    private final CountDownLatch meAsked = new CountDownLatch(1);

    /** The hub side of the realtime socket: sends hello on open. */
    private static final class WsServer extends okhttp3.WebSocketListener {
        volatile okhttp3.WebSocket ws;

        @Override
        public void onClosing(okhttp3.WebSocket webSocket, int code, String reason) {
            webSocket.close(1000, null);
        }

        @Override
        public void onOpen(okhttp3.WebSocket webSocket, okhttp3.Response response) {
            ws = webSocket;
            webSocket.send("{\"type\":\"server:hello\",\"id\":\"msg_1\",\"ts\":\"2026-12-23T10:15:30.123Z\",\"seq\":1,"
                    + "\"bootId\":\"boot_01JF8Z3W5Q9V2K7M4N6P8R0001\",\"data\":{\"protocolVersion\":1,"
                    + "\"serverTime\":\"2026-12-23T10:15:30.123Z\",\"heartbeatMs\":15000}}");
        }
    }

    /** Waits for {@code cond}, letting posted LiveData values reach the main thread. */
    private static void await(String what, java.util.function.BooleanSupplier cond) throws InterruptedException {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (System.nanoTime() < end) {
            org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle();
            if (cond.getAsBoolean()) return;
            Thread.sleep(10);
        }
        fail("timed out waiting for " + what);
    }
    private ServerPrefs prefs;

    @Before
    public void setUp() throws Exception {
        server = new MockWebServer();
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest r) throws InterruptedException {
                requests.add(r);
                String t = r.getTarget();
                if (t.equals("/api/v1/auth/login")) {
                    return json(200, "{\"user\":{\"id\":\"usr_01JF8Z3W5Q9V2K7M4N6P8R0001\",\"username\":\"admin\",\"role\":\"admin\","
                            + "\"createdAt\":\"2026-12-23T10:15:01.123Z\"},\"session\":{\"id\":\"ses_01JF8Z3W5Q9V2K7M4N6P8R0001\","
                            + "\"clientType\":\"android\",\"expiresAt\":\"2027-01-22T10:15:30.123Z\"},\"token\":\"" + issuedToken + "\"}");
                }
                if (t.equals("/api/v1/auth/me") && r.getMethod().equals("GET")) {
                    CountDownLatch gate = meGate;
                    if (gate != null) {
                        meAsked.countDown();
                        gate.await(5, TimeUnit.SECONDS);
                    }
                    return json(200, "{\"user\":{\"id\":\"usr_01JF8Z3W5Q9V2K7M4N6P8R0003\",\"username\":\"sam\",\"role\":\"member\"},"
                            + "\"access\":{\"admin\":false,\"deviceGroupIds\":[" + (hidden ? "" : "\"" + TestData.GROUP + "\"")
                            + "]},\"google\":{\"configured\":true,\"linked\":false}}");
                }
                if (t.equals("/api/v1/auth/logout")) return new MockResponse.Builder().code(204).build();
                if (t.equals("/api/v1/auth/setup") && r.getMethod().equals("GET")) return json(200, "{\"needsSetup\":true,\"codeRequired\":true}");
                if (t.equals("/api/v1/auth/setup") || t.equals("/api/v1/auth/join")) {
                    String role = t.endsWith("setup") ? "admin" : "member";
                    return json(200, "{\"user\":{\"id\":\"usr_01JF8Z3W5Q9V2K7M4N6P8R0003\",\"username\":\"new\",\"role\":\"" + role + "\","
                            + "\"createdAt\":\"2026-12-23T10:15:01.123Z\"},\"session\":{\"id\":\"ses_01JF8Z3W5Q9V2K7M4N6P8R0003\","
                            + "\"clientType\":\"android\",\"expiresAt\":\"2027-01-22T10:15:30.123Z\"},\"token\":\"" + issuedToken + "\"}");
                }
                if (t.equals("/api/v1/users")) return json(403, "{\"error\":{\"code\":\"FORBIDDEN\",\"message\":\"Only an admin can do this\"}}");
                if (t.equals("/api/v1/ws")) {
                    wsServer = new WsServer();
                    return new MockResponse.Builder().webSocketUpgrade(wsServer).build();
                }
                if (t.equals("/api/v1/devices?include=state")) {
                    if (devicesStatus == 401) return json(401, "{\"error\":{\"code\":\"UNAUTHENTICATED\",\"message\":\"Session expired\"}}");
                    return json(200, "{\"items\":[" + (hidden ? "" : Json.toJson(TestData.light())) + "]}");
                }
                if (t.equals("/api/v1/groups/" + TestData.GROUP + "/members") && r.getMethod().equals("POST")) {
                    return json(200, membership(true));
                }
                if (t.equals("/api/v1/groups/" + TestData.GROUP + "/members/" + TestData.LIGHT) && r.getMethod().equals("DELETE")) {
                    return json(200, membership(false));
                }
                if (t.equals("/api/v1/groups")) return json(200, "{\"items\":[" + Json.toJson(TestData.group()) + "]}");
                if (t.equals("/api/v1/networks")) {
                    CountDownLatch gate = networksGate;
                    if (gate != null) {
                        networksAsked.countDown();
                        gate.await(5, TimeUnit.SECONDS);
                    }
                    return json(200, networksBody);
                }
                if (t.endsWith("/commands")) return json(200, "{\"id\":\"cmd_01JF8Z3W5Q9V2K7M4N6P8R0001\",\"deviceId\":\"" + TestData.LIGHT
                        + "\",\"request\":{\"type\":\"set\",\"capability\":\"power\",\"value\":true},\"status\":\"succeeded\","
                        + "\"createdAt\":\"2026-12-23T10:15:01.123Z\"}");
                if (t.equals("/api/v1/discovery/scan")) return json(200, "{\"items\":[]}");
                if (t.startsWith("/api/v1/discovery/candidates/")) return json(201, Json.toJson(TestData.sensor()));
                if (t.equals("/api/v1/devices") && r.getMethod().equals("POST")) {
                    return json(201, Json.toJson(TestData.sensor()));
                }
                if (t.equals("/api/v1/auth/google/nonce")) {
                    return json(200, "{\"nonce\":\"test-nonce-0123456789\",\"expiresAt\":\"2026-12-29T10:15:30.123Z\"}");
                }
                if (t.equals("/api/v1/auth/google/token")) {
                    return json(200, "{\"signup\":{\"ticket\":\"test-ticket-0123456789012345\",\"email\":\"meera@example.com\","
                            + "\"suggestedUsername\":\"meera\",\"expiresAt\":\"2026-12-29T10:15:30.123Z\"}}");
                }
                if (t.equals("/api/v1/auth/me") && r.getMethod().equals("DELETE")) return deleteAnswer;
                return json(404, "{\"error\":{\"code\":\"NOT_FOUND\",\"message\":\"no route\"}}");
            }
        });
        server.start();
        Context ctx = ApplicationProvider.getApplicationContext();
        prefs = new ServerPrefs(ctx.getSharedPreferences("repo-test-" + UUID.randomUUID(), Context.MODE_PRIVATE));
        repo = new DefaultRepository(prefs, tokens, (task, delay) -> () -> {}, io, () -> SYNC_CLOCK);
        repo.saveServer(ServerConfig.of(server.getHostName(), server.getPort()));
    }

    @After
    public void tearDown() {
        server.close();
        io.shutdownNow();
    }

    private static MockResponse json(int code, String body) {
        return new MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body).build();
    }

    @Test
    public void FR_DEV_07_membershipCallsUpdateTheStoreAtOnceAndReportWhatMoved() throws Exception {
        repo.login("admin", "pw");
        repo.refresh();
        List<com.nexus.core.present.MembershipMove> removed = repo.removeGroupMember(TestData.GROUP, TestData.LIGHT);
        assertEquals(TestData.GROUP, removed.get(0).fromGroupId);
        assertNull(removed.get(0).toGroupId);
        idle();
        assertEquals(List.of(), repo.store().getValue().groups.get(TestData.GROUP).deviceIds);
        assertEquals(List.of(), repo.store().getValue().device(TestData.LIGHT).groupIds);

        List<com.nexus.core.present.MembershipMove> added = repo.addGroupMembers(TestData.GROUP, List.of(TestData.LIGHT));
        assertEquals(TestData.GROUP, added.get(0).toGroupId);
        idle();
        assertEquals(List.of(TestData.GROUP), repo.store().getValue().device(TestData.LIGHT).groupIds);
        assertTrue(requests.get(requests.size() - 1).getBody().utf8().contains(TestData.LIGHT));
    }

    /** What GET /networks answers; tests set it. */
    private volatile String networksBody = "{\"items\":[]}";
    /** While set, GET /networks answers only after it opens. */
    private volatile CountDownLatch networksGate;
    private final CountDownLatch networksAsked = new CountDownLatch(1);

    @Test
    public void FR_LOG_04_networksThatHideActivityAreReadFromGetNetworks() throws Exception {
        networksBody = "{\"items\":["
                + "{\"id\":\"net_hidden\",\"name\":\"Home\",\"role\":\"member\",\"status\":\"active\",\"canSeeActivity\":false},"
                + "{\"id\":\"net_shown\",\"name\":\"Office\",\"role\":\"member\",\"status\":\"active\",\"canSeeActivity\":true},"
                + "{\"id\":\"net_absent\",\"name\":\"Club\",\"role\":\"member\",\"status\":\"active\"}]}";
        repo.login("admin", "pw-" + UUID.randomUUID());
        assertTrue(repo.hiddenActivityNetworks().getValue().isEmpty());
        repo.refreshMe();
        // Only an explicit false hides; a field the hub does not send hides nothing.
        awaitHidden(java.util.Set.of("net_hidden"));
        // An empty answer decides nothing new: the hub still refuses what it must.
        networksBody = "{\"items\":[]}";
        repo.refreshMe();
        awaitHidden(java.util.Set.of());
    }

    @Test
    public void FR_AUTH_01_whoSeesActivityThatArrivesAfterSignOutIsDropped() throws Exception {
        networksBody = "{\"items\":[{\"id\":\"net_hidden\",\"name\":\"Home\",\"role\":\"member\","
                + "\"status\":\"active\",\"canSeeActivity\":false}]}";
        repo.login("sam", "pw-" + UUID.randomUUID());
        CountDownLatch gate = new CountDownLatch(1);
        networksGate = gate;
        repo.refreshMe();
        assertTrue(networksAsked.await(5, TimeUnit.SECONDS));

        repo.clearSession();
        gate.countDown();
        io.submit(() -> { }).get(10, TimeUnit.SECONDS); // the late answer has been handled
        idle();

        assertTrue(repo.hiddenActivityNetworks().getValue().isEmpty());
    }

    /** The refresh runs off the main thread: wait for the answer, with a deadline. */
    private void awaitHidden(java.util.Set<String> want) throws InterruptedException {
        long deadline = System.nanoTime() + 5_000_000_000L;
        while (!want.equals(repo.hiddenActivityNetworks().getValue())) {
            idle();
            if (System.nanoTime() > deadline) fail("hidden networks " + repo.hiddenActivityNetworks().getValue());
            Thread.sleep(10);
        }
    }

    private static void idle() {
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle();
    }

    private static String membership(boolean added) {
        com.nexus.core.dto.Group g = TestData.group();
        if (!added) g.deviceIds = List.of();
        return "{\"group\":" + Json.toJson(g) + ",\"moved\":[{\"deviceId\":\"" + TestData.LIGHT + "\",\""
                + (added ? "toGroupId" : "fromGroupId") + "\":\"" + TestData.GROUP + "\"}]}";
    }

    @Test
    public void FR_AUTH_01_loginStoresTokenAndSendsBearer() throws Exception {
        assertFalse(repo.isLoggedIn());
        repo.login("admin", "pw-" + UUID.randomUUID());
        assertTrue(repo.isLoggedIn());
        assertEquals(issuedToken, tokens.token);
        assertTrue(server.takeRequest(5, TimeUnit.SECONDS).getBody().utf8().contains("\"clientType\":\"android\""));
        repo.refresh();
        RecordedRequest devices = requests.get(requests.size() - 2);
        assertEquals("Bearer " + issuedToken, devices.getHeaders().get("Authorization"));
        assertEquals(1, repo.store().getValue().devices.size());
        assertEquals(1, repo.store().getValue().groups.size());
    }

    @Test
    public void SRS_8_2_serverIsRememberedAndChangingItDropsTheSession() throws Exception {
        repo.login("admin", "pw");
        assertEquals(repo.server(), prefs.load());
        DefaultRepository restarted = new DefaultRepository(prefs, tokens, (task, delay) -> () -> {}, io, () -> 0L);
        assertTrue("token and hub survive a restart", restarted.isLoggedIn());
        repo.saveServer(ServerConfig.of("192.168.1.99", 3000));
        assertFalse("the new hub has no session", repo.isLoggedIn());
        assertNull("the new hub's token slot is empty", tokens.byHub.get(repo.server().hubKey()));
        assertTrue("hub switch drops the old hub's cached devices", repo.store().getValue() == null
                || repo.store().getValue().devices.isEmpty());
    }

    @Test
    public void NFR_SEC_01_switchingHubsAtoBtoANeverLeaksTokens() throws Exception {
        MockWebServer b = new MockWebServer();
        List<RecordedRequest> bRequests = new CopyOnWriteArrayList<>();
        String tokenB = "test-b-" + UUID.randomUUID();
        b.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest r) {
                bRequests.add(r);
                if (r.getTarget().equals("/api/v1/auth/login")) {
                    return json(200, "{\"user\":{\"id\":\"usr_01JF8Z3W5Q9V2K7M4N6P8R0002\",\"username\":\"admin\",\"role\":\"admin\","
                            + "\"createdAt\":\"2026-12-23T10:15:01.123Z\"},\"session\":{\"id\":\"ses_01JF8Z3W5Q9V2K7M4N6P8R0002\","
                            + "\"clientType\":\"android\",\"expiresAt\":\"2027-01-22T10:15:30.123Z\"},\"token\":\"" + tokenB + "\"}");
                }
                boolean authed = ("Bearer " + tokenB).equals(r.getHeaders().get("Authorization"));
                if (authed && r.getTarget().equals("/api/v1/devices?include=state")) return json(200, "{\"items\":[]}");
                if (authed && r.getTarget().equals("/api/v1/groups")) return json(200, "{\"items\":[]}");
                return json(401, "{\"error\":{\"code\":\"UNAUTHENTICATED\",\"message\":\"Missing session\"}}");
            }
        });
        b.start();
        try {
            ServerConfig hubA = repo.server();
            ServerConfig hubB = ServerConfig.of(b.getHostName(), b.getPort());
            repo.login("admin", "pw");
            repo.refresh();

            repo.saveServer(hubB); // A -> B
            assertFalse(repo.isLoggedIn());
            assertFalse(repo.hasSession(hubB));
            assertTrue(repo.hasSession(hubA));
            try {
                repo.refresh();
                fail("hub B has no session yet");
            } catch (NexusApiException expected) {
                assertTrue(expected.isUnauthenticated());
            }
            repo.login("admin", "pw");
            repo.refresh();
            for (RecordedRequest r : bRequests) {
                assertFalse("hub B never receives hub A's token",
                        String.valueOf(r.getHeaders().get("Authorization")).contains(issuedToken));
            }
            assertEquals("Bearer " + tokenB, bRequests.get(bRequests.size() - 1).getHeaders().get("Authorization"));

            int before = requests.size();
            repo.saveServer(hubA); // B -> A: A's own session is still there
            assertTrue(repo.isLoggedIn());
            repo.refresh();
            for (RecordedRequest r : requests.subList(before, requests.size())) {
                assertEquals("Bearer " + issuedToken, r.getHeaders().get("Authorization"));
            }
            assertEquals(tokenB, tokens.byHub.get(hubB.hubKey()));
            assertEquals(issuedToken, tokens.byHub.get(hubA.hubKey()));
        } finally {
            b.close();
        }
    }

    @Test
    public void NFR_SEC_01_legacyTokenIsMigratedToTheConfiguredHub() {
        DefaultRepository restarted = new DefaultRepository(prefs, tokens, (task, delay) -> () -> {}, io, () -> 0L);
        assertEquals(repo.server().hubKey(), tokens.migratedFor);
        assertFalse(restarted.isLoggedIn());
    }

    @Test
    public void FR_CMD_01_sendCommandCarriesAFreshIdempotencyKeyPerAction() throws Exception {
        repo.login("admin", "pw");
        repo.sendCommand(TestData.LIGHT, CommandRequest.set("power", true));
        repo.sendCommand(TestData.LIGHT, CommandRequest.set("power", true));
        List<String> keys = new java.util.ArrayList<>();
        for (RecordedRequest r : requests) {
            if (r.getTarget().endsWith("/commands")) {
                keys.add(Json.fromJson(r.getBody().utf8(), CommandRequest.class).idempotencyKey);
            }
        }
        assertEquals(2, keys.size());
        assertTrue(keys.get(0).matches("^[A-Za-z0-9_-]{8,64}$"));
        assertFalse(keys.get(0).equals(keys.get(1)));
    }

    @Test
    public void FR_DISC_05_discoveryScanSendsEmptyBodyAndApproveUpdatesTheStore() throws Exception {
        repo.login("admin", "pw");
        repo.scanDiscovery();
        RecordedRequest scan = requests.get(requests.size() - 1);
        assertEquals("/api/v1/discovery/scan", scan.getTarget());
        assertEquals("{}", scan.getBody().utf8());
        assertNotNull(repo.approveCandidate("cand_01JF8Z3W5Q9V2K7M4N6P8R0001", null));
        assertEquals("{}", requests.get(requests.size() - 1).getBody().utf8());
        assertNotNull(repo.store().getValue().device(TestData.SENSOR));
    }

    @Test
    public void NFR_SEC_01_a401EndsTheSessionState() throws Exception {
        repo.login("admin", "pw");
        devicesStatus = 401;
        try {
            repo.refresh();
            fail("expected 401");
        } catch (NexusApiException e) {
            assertTrue(e.isUnauthenticated());
        }
        assertEquals(ConnectionState.UNAUTHENTICATED, repo.connection().getValue());
    }

    @Test
    public void FR_AUTH_04_logoutRevokesAndForgets() throws Exception {
        repo.login("admin", "pw");
        repo.logout();
        assertEquals("/api/v1/auth/logout", requests.get(requests.size() - 1).getTarget());
        assertFalse(repo.isLoggedIn());
        assertNull(tokens.token);
        repo.login("admin", "pw");
        server.close(); // an unreachable hub must not keep the user signed in
        repo.logout();
        assertFalse(repo.isLoggedIn());
        assertNull(tokens.token);
    }

    @Test
    public void FR_DEV_01_createdDeviceAppearsInTheStoreImmediately() throws Exception {
        repo.login("admin", "pw");
        CreateDeviceRequest body = new CreateDeviceRequest();
        body.name = "Hall Sensor";
        assertNotNull(repo.createDevice(body));
        assertNotNull(repo.store().getValue().device(TestData.SENSOR));
    }

    // ------------------------------------------------------------------ AND-004 accounts and sync

    @Test
    public void FR_AUTH_01_setupAndJoinKeepTheSessionAndTheRole() throws Exception {
        assertTrue(repo.setupStatus().needsSetup);
        repo.completeSetup("owner", "long-enough-pw", "abcde12345");
        RecordedRequest setup = requests.get(requests.size() - 1);
        assertEquals("POST /api/v1/auth/setup", setup.getMethod() + " " + setup.getTarget());
        String body = setup.getBody().utf8();
        assertTrue(body, body.contains("\"clientType\":\"android\"") && body.contains("\"setupCode\":\"ABCDE12345\""));
        assertTrue(repo.isLoggedIn());
        assertEquals(issuedToken, tokens.token);
        assertEquals("admin", repo.user().getValue().role);

        repo.logout();
        assertNull(repo.user().getValue());
        repo.join("fake-join-token-0123456789", "long-enough-pw");
        assertTrue(repo.isLoggedIn());
        assertEquals("member", repo.user().getValue().role);
    }

    @Test
    public void NFR_SEC_01_a403OnAnAdminCallKeepsTheSession() throws Exception {
        repo.login("admin", "pw");
        try {
            repo.userList();
            fail("expected 403");
        } catch (NexusApiException e) {
            assertTrue(e.isForbidden());
            assertEquals("Only an admin can do this", e.userMessage());
        }
        assertTrue(repo.isLoggedIn());
        assertFalse(ConnectionState.UNAUTHENTICATED == repo.connection().getValue());
    }

    @Test
    public void NFR_SEC_01_a401KeepsTheHubsReasonForSignIn() throws Exception {
        repo.login("admin", "pw");
        devicesStatus = 401;
        try {
            repo.refresh();
            fail("expected 401");
        } catch (NexusApiException expected) {
            // the reason is what matters here
        }
        assertEquals("Session expired", repo.signOutReason());
        repo.login("admin", "pw");
        assertNull("a new sign-in clears the old reason", repo.signOutReason());
    }

    @Test
    public void NFR_REL_02_theNetworkHintReachesTheSyncIndicator() {
        repo.networkLost();
        assertTrue(repo.sync().getValue().networkMissing);
        repo.networkAvailable();
        assertFalse(repo.sync().getValue().networkMissing);
    }

    @Test
    public void FR_UI_07_realtimeLiveThen4001SignsOutWithTheReason() throws Exception {
        repo.login("admin", "pw");
        repo.startRealtime();
        await("sync Live", () -> repo.sync().getValue() != null && repo.sync().getValue().kind == com.nexus.core.SyncStatus.Kind.LIVE);
        assertEquals(SYNC_CLOCK, repo.sync().getValue().lastSyncedAtMs);
        assertEquals(ConnectionState.ONLINE, repo.connection().getValue());

        wsServer.ws.close(4001, "session revoked");
        await("signed out", () -> repo.connection().getValue() == ConnectionState.UNAUTHENTICATED);
        assertEquals("session revoked", repo.signOutReason());
        await("sync Signed out", () -> repo.sync().getValue().kind == com.nexus.core.SyncStatus.Kind.SIGNED_OUT);
        assertEquals("session revoked", repo.sync().getValue().signedOutReason);
        repo.clearSession();
        assertEquals(com.nexus.core.SyncStatus.Kind.OFFLINE, repo.sync().getValue().kind);
    }

    @Test
    public void FR_AUTH_01_accessComesFromMeAndAccessChangedPrunesTheStore() throws Exception {
        repo.login("sam", "pw");
        assertNull(repo.access().getValue());
        repo.startRealtime();
        await("access from /auth/me", () -> repo.access().getValue() != null);
        assertFalse(repo.access().getValue().admin);
        assertFalse(repo.google().getValue().linked);
        await("snapshot", () -> repo.store().getValue() != null && !repo.store().getValue().devices.isEmpty());

        hidden = true;
        wsServer.ws.send("{\"type\":\"access.changed\",\"id\":\"msg_2\",\"ts\":\"2026-12-23T10:15:31.123Z\",\"seq\":2,"
                + "\"bootId\":\"boot_01JF8Z3W5Q9V2K7M4N6P8R0001\",\"data\":{\"access\":{\"admin\":false,\"deviceGroupIds\":[]}}}");
        await("pruned", () -> repo.store().getValue().devices.isEmpty()
                && repo.access().getValue().deviceGroupIds.isEmpty());

        io.submit(() -> repo.logout()).get(10, TimeUnit.SECONDS); // off the main thread, as in the app
        await("access forgotten", () -> repo.access().getValue() == null && repo.google().getValue() == null);
    }

    @Test
    public void FR_AUTH_01_anAnswerAboutTheAccountThatArrivesAfterSignOutIsDropped() throws Exception {
        repo.login("sam", "pw");
        CountDownLatch gate = new CountDownLatch(1);
        meGate = gate;
        Future<?> late = io.submit(() -> repo.refreshMe());
        assertTrue(meAsked.await(5, TimeUnit.SECONDS));

        repo.clearSession();
        gate.countDown();
        late.get(10, TimeUnit.SECONDS);
        idle();

        assertNull(repo.user().getValue());
        assertNull(repo.access().getValue());
        assertNull(repo.google().getValue());
    }

    @Test
    public void theBuildsOnlineHubIsUsedUntilThePersonChoosesAnother() {
        ServerConfig online = ServerConfig.parse("https://hub.example.com", "");
        ServerPrefs fresh = new ServerPrefs(ApplicationProvider.<Context>getApplicationContext()
                .getSharedPreferences("repo-test-" + UUID.randomUUID(), Context.MODE_PRIVATE));
        DefaultRepository first = new DefaultRepository(fresh, tokens, (task, delay) -> () -> {}, io, () -> SYNC_CLOCK, online);
        assertEquals(online, first.server());
        assertNull("nothing was chosen", fresh.load());

        ServerConfig own = ServerConfig.of("192.168.1.20", 3000);
        first.saveServer(own);
        DefaultRepository next = new DefaultRepository(fresh, tokens, (task, delay) -> () -> {}, io, () -> SYNC_CLOCK, online);
        assertEquals("a chosen hub is kept", own, next.server());
    }

    @Test
    public void NFR_SEC_01_anUnknownGoogleAccountGetsAnOfferAndNoSession() throws Exception {
        String nonce = repo.googleNonce();
        assertEquals("test-nonce-0123456789", nonce);
        com.nexus.core.dto.GoogleSignupOffer offer = repo.googleSignIn("test.id.token", nonce);
        assertEquals("meera", offer.suggestedUsername);
        assertFalse(repo.isLoggedIn());
        String body = requests.get(requests.size() - 1).getBody().utf8();
        assertTrue(body.contains("\"nonce\":\"" + nonce + "\""));
        assertTrue(body.contains("\"offerSignup\":true"));
    }

    @Test
    public void NFR_SEC_01_aRefusedDeletionKeepsTheSessionAndAnAcceptedOneEndsIt() throws Exception {
        repo.login("sam", "pw");
        deleteAnswer = json(409, "{\"error\":{\"code\":\"CONFLICT\",\"message\":\"You are the last admin\","
                + "\"details\":{\"reason\":\"last_network_admin\"}}}");
        try {
            repo.deleteAccount("pw", null);
            fail("expected the refusal");
        } catch (com.nexus.core.NexusApiException e) {
            assertEquals("last_network_admin", e.reason());
        }
        assertTrue(repo.isLoggedIn());

        deleteAnswer = new MockResponse.Builder().code(204).build();
        repo.deleteAccount("pw", null);
        assertFalse(repo.isLoggedIn());
        assertEquals("{\"currentPassword\":\"pw\"}", requests.get(requests.size() - 1).getBody().utf8());
    }
}
