package com.nexus.android.repository;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.nexus.android.testing.TestData;
import com.nexus.core.ConnectionState;
import com.nexus.core.Json;
import com.nexus.core.ServerConfig;
import com.nexus.core.dto.CreateDeviceRequest;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.Group;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import mockwebserver3.Dispatcher;
import mockwebserver3.MockResponse;
import mockwebserver3.MockWebServer;
import mockwebserver3.RecordedRequest;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Shadows;

/** AND-009: the production repository keeps to the chosen network (ADR-0016), against MockWebServer. */
@RunWith(AndroidJUnit4.class)
public class NetworkRepositoryTest {
    private static final String HOME = "net_00000000000000000000000001";
    private static final String CABIN = "net_00000000000000000000000002";
    private static final String USER = "usr_01JF8Z3W5Q9V2K7M4N6P8R0003";
    private static final String CODE = "ABCDE-12345"; // the shape of a code, not one

    private final List<RecordedRequest> requests = new CopyOnWriteArrayList<>();
    private final List<String> bodies = new CopyOnWriteArrayList<>();
    /** The memberships /auth/me answers; null is a hub without networks. */
    private volatile String networks = list(member(HOME, "admin", "active"), member(CABIN, "member", "active"));
    private volatile okhttp3.WebSocket socket;
    private MockWebServer server;
    private SharedPreferences stored;
    private ServerPrefs prefs;
    private DefaultRepository repo;
    /** A real thread, as in the app: realtime follow-ups must not run on the socket's own thread. */
    private final java.util.concurrent.ExecutorService io = java.util.concurrent.Executors.newSingleThreadExecutor();
    private String token;

    private final TokenStore tokens = new TokenStore() {
        @Override public String load(String hub) { return token; }
        @Override public void save(String hub, String t) { token = t; }
        @Override public void clear(String hub) { token = null; }
        @Override public void migrateLegacy(String hub) {}
    };

    private static String member(String id, String role, String status) {
        return "{\"id\":\"" + id + "\",\"name\":\"" + (id.equals(HOME) ? "Home" : "Cabin") + "\",\"role\":\"" + role
                + "\",\"status\":\"" + status + "\"}";
    }

    private static String list(String... memberships) {
        return "[" + String.join(",", memberships) + "]";
    }

    private static MockResponse json(int code, String body) {
        return new MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body).build();
    }

    private static Device device(Device d, String networkId) {
        d.networkId = networkId;
        return d;
    }

    private static String session() {
        return "{\"user\":{\"id\":\"" + USER + "\",\"username\":\"sam\",\"role\":\"member\","
                + "\"createdAt\":\"2026-12-23T10:15:01.123Z\"},\"session\":{\"id\":\"ses_01JF8Z3W5Q9V2K7M4N6P8R0003\","
                + "\"clientType\":\"android\",\"expiresAt\":\"2027-01-22T10:15:30.123Z\"},\"token\":\"t-" + UUID.randomUUID() + "\"}";
    }

    @Before
    public void setUp() throws Exception {
        server = new MockWebServer();
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest r) {
                requests.add(r);
                String body = r.getBody() == null ? "" : r.getBody().utf8();
                bodies.add(body);
                String t = r.getTarget();
                if (t.equals("/api/v1/auth/login") || t.equals("/api/v1/auth/signup")) return json(200, session());
                if (t.equals("/api/v1/auth/me")) {
                    boolean admin = networks != null && networks.contains("\"role\":\"admin\",\"status\":\"active\"");
                    return json(200, "{\"user\":{\"id\":\"" + USER + "\",\"username\":\"sam\",\"role\":\"member\"},"
                            + "\"access\":{\"admin\":" + admin + ",\"deviceGroupIds\":[]"
                            + (networks == null ? "" : ",\"networks\":" + networks) + "}}");
                }
                if (t.equals("/api/v1/ws")) {
                    return new MockResponse.Builder().webSocketUpgrade(new okhttp3.WebSocketListener() {
                        @Override
                        public void onOpen(okhttp3.WebSocket ws, okhttp3.Response response) {
                            socket = ws;
                            ws.send("{\"type\":\"server:hello\",\"id\":\"msg_1\",\"ts\":\"2026-12-23T10:15:30.123Z\",\"seq\":1,"
                                    + "\"bootId\":\"boot_01JF8Z3W5Q9V2K7M4N6P8R0001\",\"data\":{\"protocolVersion\":1,"
                                    + "\"serverTime\":\"2026-12-23T10:15:30.123Z\",\"heartbeatMs\":15000}}");
                        }

                        @Override
                        public void onClosing(okhttp3.WebSocket ws, int code, String reason) {
                            ws.close(1000, null);
                        }
                    }).build();
                }
                boolean networked = networks != null;
                if (t.equals("/api/v1/devices?include=state")) {
                    String items = "";
                    if (!networked) items = Json.toJson(TestData.light()) + "," + Json.toJson(TestData.sensor());
                    else {
                        if (networks.contains(HOME)) items = Json.toJson(device(TestData.light(), HOME));
                        if (networks.contains(CABIN)) {
                            items += (items.isEmpty() ? "" : ",") + Json.toJson(device(TestData.sensor(), CABIN));
                        }
                    }
                    return json(200, "{\"items\":[" + items + "]}");
                }
                if (t.equals("/api/v1/groups") && r.getMethod().equals("GET")) {
                    Group g = TestData.group();
                    g.networkId = networked ? HOME : null;
                    return json(200, "{\"items\":[" + (networked && !networks.contains(HOME) ? "" : Json.toJson(g)) + "]}");
                }
                if (t.equals("/api/v1/groups")) return json(201, Json.toJson(TestData.group()));
                if (t.equals("/api/v1/devices")) return json(201, Json.toJson(device(TestData.sensor(), CABIN)));
                if (t.startsWith("/api/v1/events")) return json(200, "{\"items\":[]}");
                if (t.equals("/api/v1/networks/join/preview")) {
                    return json(200, "{\"networkName\":\"Cabin\",\"admins\":[\"priya\"],\"approveJoins\":true}");
                }
                if (t.equals("/api/v1/networks/join")) {
                    networks = list(member(CABIN, "member", "pending"));
                    return json(200, member(CABIN, "member", "pending"));
                }
                return json(404, "{\"error\":{\"code\":\"NOT_FOUND\",\"message\":\"no route\"}}");
            }
        });
        server.start();
        Context ctx = ApplicationProvider.getApplicationContext();
        stored = ctx.getSharedPreferences("network-test-" + UUID.randomUUID(), Context.MODE_PRIVATE);
        prefs = new ServerPrefs(stored);
        repo = newRepository();
        repo.saveServer(ServerConfig.of(server.getHostName(), server.getPort()));
    }

    @After
    public void tearDown() {
        repo.setForeground(false);
        server.close();
        io.shutdownNow();
    }

    private DefaultRepository newRepository() {
        return new DefaultRepository(prefs, tokens, (task, delay) -> () -> {}, io, () -> 0L);
    }

    private static void idle() {
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idle();
    }

    private static void await(String what, java.util.function.BooleanSupplier cond) throws InterruptedException {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (System.nanoTime() < end) {
            idle();
            if (cond.getAsBoolean()) return;
            Thread.sleep(10);
        }
        fail("timed out waiting for " + what);
    }

    private void signIn(DefaultRepository r) throws Exception {
        r.login("sam", "not-a-real-password");
        r.refreshMe();
        r.refresh();
        idle();
    }

    private List<String> shown() {
        idle();
        List<String> ids = new ArrayList<>();
        if (repo.store().getValue() != null) for (Device d : repo.store().getValue().devices) ids.add(d.id);
        return ids;
    }

    private String chosen() {
        idle();
        return repo.selectedNetwork().getValue();
    }

    private String lastBody(String path) {
        for (int i = requests.size() - 1; i >= 0; i--) {
            if (requests.get(i).getTarget().startsWith(path) && requests.get(i).getMethod().equals("POST")) return bodies.get(i);
        }
        throw new AssertionError("no POST " + path);
    }

    private String lastTarget() {
        return requests.get(requests.size() - 1).getTarget();
    }

    @Test
    public void FR_UI_03_onlyTheChosenNetworkIsShownAndTheChoiceIsRemembered() throws Exception {
        signIn(repo);
        assertEquals(HOME, chosen());
        assertEquals(List.of(TestData.LIGHT), shown());
        assertEquals(1, repo.store().getValue().groups.size());

        repo.selectNetwork(CABIN);
        assertEquals(List.of(TestData.SENSOR), shown());
        assertTrue(repo.store().getValue().groups.isEmpty());

        repo.selectNetwork("net_not_mine");
        assertEquals(CABIN, chosen());

        repo = newRepository(); // process death: same account, same hub
        repo.refreshMe();
        repo.refresh();
        assertEquals(CABIN, chosen());
        assertEquals(List.of(TestData.SENSOR), shown());
    }

    @Test
    public void NFR_SEC_01_aNetworkThatIsGoneLeavesMemoryAndDiskAtOnce() throws Exception {
        signIn(repo);
        repo.selectNetwork(CABIN);
        assertTrue(stored.getAll().containsValue(CABIN));
        networks = list(member(HOME, "admin", "active"));
        repo.refreshMe();
        assertEquals(HOME, chosen());
        assertEquals(List.of(TestData.LIGHT), shown());
        assertFalse(stored.getAll().containsValue(CABIN));
        assertFalse(stored.getAll().toString().contains(CABIN));

        networks = list();
        repo.refreshMe();
        assertNull(chosen());
        assertEquals(List.of(), shown());
    }

    @Test
    public void FR_DEV_01_whatIsCreatedAndReadGoesToTheChosenNetwork() throws Exception {
        signIn(repo);
        repo.createGroup("Desk");
        assertTrue(lastBody("/api/v1/groups").contains("\"networkId\":\"" + HOME + "\""));
        CreateDeviceRequest r = new CreateDeviceRequest();
        r.name = "x";
        repo.createDevice(r);
        assertTrue(lastBody("/api/v1/devices").contains("\"networkId\":\"" + HOME + "\""));
        repo.events(null);
        assertTrue(lastTarget(), lastTarget().contains("networkId=" + HOME));
    }

    @Test
    public void SRS_8_2_aHubWithoutNetworksShowsEverythingAndIsSentNoNetwork() throws Exception {
        networks = null;
        signIn(repo);
        assertNull(chosen());
        assertEquals(2, shown().size());
        repo.createGroup("Desk");
        assertFalse(lastBody("/api/v1/groups").contains("networkId"));
        repo.events(null);
        assertFalse(lastTarget().contains("networkId"));
    }

    @Test
    public void FR_AUTH_01_joiningRemembersWhoApprovesAndAccessChangedLetsInOrOut() throws Exception {
        networks = list();
        repo.signup("sam", "not-a-real-password", null);
        repo.refreshMe();
        assertNull(chosen());

        assertEquals("priya", repo.previewJoinCode(CODE).admins.get(0));
        repo.joinNetwork(CODE, List.of("priya"));
        assertEquals(CABIN, chosen());
        assertEquals(List.of("priya"), repo.pendingAdmins(CABIN));
        assertFalse("the code is not stored", stored.getAll().toString().contains("12345"));
        assertEquals(List.of(), shown());

        repo.setForeground(true);
        repo.startRealtime();
        await("online", () -> repo.connection().getValue() == ConnectionState.ONLINE);
        networks = list(member(CABIN, "member", "active"));
        socket.send(accessChanged(2, networks));
        await("approved", () -> shown().equals(List.of(TestData.SENSOR))
                && "active".equals(repo.access().getValue().networks.get(0).status));

        networks = list();
        socket.send(accessChanged(3, "[]"));
        await("removed", () -> shown().isEmpty() && chosen() == null);
        assertEquals(List.of(), repo.pendingAdmins(CABIN));
        assertFalse(stored.getAll().toString().contains(CABIN));
    }

    private static String accessChanged(int seq, String memberships) {
        return "{\"type\":\"access.changed\",\"id\":\"msg_" + seq + "\",\"ts\":\"2026-12-23T10:15:30.123Z\",\"seq\":" + seq
                + ",\"bootId\":\"boot_01JF8Z3W5Q9V2K7M4N6P8R0001\",\"data\":{\"access\":{\"admin\":false,\"deviceGroupIds\":[],"
                + "\"networks\":" + memberships + "}}}";
    }

    @Test
    public void signingOutForgetsTheChoiceOnScreen() throws Exception {
        signIn(repo);
        repo.logout();
        assertNull(chosen());
    }
}
