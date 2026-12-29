package com.nexus.android.ui;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.nexus.android.R;
import com.nexus.android.system.HubScanner;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.testing.TestData;
import com.nexus.android.ui.discovery.DiscoveryViewModel;
import com.nexus.android.ui.history.CommandHistoryViewModel;
import com.nexus.android.ui.setup.ServerSetupViewModel;
import com.nexus.core.ConnectionState;
import com.nexus.core.Json;
import com.nexus.core.NexusApiException;
import com.nexus.core.ServerConfig;
import com.nexus.core.dto.CommandPage;
import com.nexus.core.dto.DiscoveryCandidate;
import com.nexus.core.ws.Payloads;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class ReviewFixesViewModelTest {
    private static final String LINK_B = "nexus://connect?url=http%3A%2F%2F192.168.1.99%3A3000";
    private final Context ctx = ApplicationProvider.getApplicationContext();

    private static ServerSetupViewModel setup(FakeRepository repo, HubScanner scanner) {
        return new ServerSetupViewModel(repo, Runnable::run, scanner);
    }

    private static HubScanner noScan() {
        return HubScanner.none((t, d) -> () -> {});
    }

    /** A scanner whose browser sinks and timers the test drives. */
    private static HubScanner manualScanner(List<HubScanner.Found> sinks, List<Runnable> timers) {
        return new HubScanner(new HubScanner.Browser() {
            @Override
            public void start(HubScanner.Found f) {
                sinks.add(f);
            }

            @Override
            public void stop() {}
        }, new HubScanner.Lock() {
            @Override
            public void acquire() {}

            @Override
            public void release() {}
        }, (task, delay) -> {
            timers.add(task);
            return () -> timers.remove(task);
        }, List::of);
    }

    @Test
    public void SRS_8_2_pairingLinkPrefillsWhenNoHubIsConfigured() {
        FakeRepository repo = new FakeRepository();
        ServerSetupViewModel vm = setup(repo, noScan());
        vm.openLink("nexus://connect?url=http%3A%2F%2F192.168.1.20%3A3000&token=secret");
        assertEquals(ServerConfig.of("192.168.1.20", 3000), vm.prefill().getValue().take());
        assertNull("no confirmation needed", vm.confirmSwitch().getValue());
        assertTrue("nothing saved by a link", repo.calls.isEmpty());
    }

    @Test
    public void NFR_SEC_01_pairingLinkToAnotherHubAsksFirstAndChangesNothingUntilConfirmed() {
        FakeRepository repo = FakeRepository.withDevices(); // configured: 192.168.1.20:3000, signed in
        ServerSetupViewModel vm = setup(repo, noScan());
        vm.openLink(LINK_B);
        ServerSetupViewModel.SwitchPrompt p = vm.confirmSwitch().getValue().take();
        assertEquals(ServerConfig.of("192.168.1.20", 3000), p.from);
        assertEquals(ServerConfig.of("192.168.1.99", 3000), p.to);
        assertTrue(p.needsSignIn);
        assertTrue(p.fromLink);
        assertNull("not even pre-filled before the user confirms", vm.prefill().getValue());
        assertTrue(repo.calls.isEmpty());
        assertEquals(ServerConfig.of("192.168.1.20", 3000), repo.server);
        assertEquals("Switch hub from 192.168.1.20:3000 to 192.168.1.99:3000? You'll need to sign in again.",
                ctx.getString(R.string.setup_switch_message, p.from.display(), p.to.display()));

        vm.confirm(p);
        assertEquals(p.to, vm.prefill().getValue().take());
        assertTrue("still nothing saved", repo.calls.isEmpty());
        vm.save("192.168.1.99", "3000"); // already confirmed: no second prompt
        assertEquals(List.of("saveServer 192.168.1.99:3000"), repo.calls);
        assertFalse(vm.saved().getValue().take());
    }

    @Test
    public void SRS_8_2_aLinkToTheSameHubOrAnInvalidLinkChangesNothing() {
        FakeRepository repo = FakeRepository.withDevices();
        ServerSetupViewModel vm = setup(repo, noScan());
        vm.openLink("nexus://connect?url=http%3A%2F%2F192.168.1.20%3A3000");
        assertNull(vm.confirmSwitch().getValue());
        assertNotNull(vm.prefill().getValue());
        vm.openLink("nexus://connect?url=http%3A%2F%2F192.168.1.20"); // no port
        assertEquals(ctx.getString(R.string.setup_link_invalid, "The hub address has no port"),
                vm.status().getValue().message.resolve(ctx));
        assertTrue(repo.calls.isEmpty());
    }

    @Test
    public void SRS_8_2_manualSwitchIsConfirmedAndWordedBySession() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.sessions.add(ServerConfig.of("192.168.1.99", 3000));
        ServerSetupViewModel vm = setup(repo, noScan());
        vm.save("192.168.1.99", "3000");
        ServerSetupViewModel.SwitchPrompt p = vm.confirmSwitch().getValue().take();
        assertFalse("B already has a session", p.needsSignIn);
        assertFalse(p.fromLink);
        assertTrue(repo.calls.isEmpty());
        vm.confirm(p);
        assertEquals(List.of("saveServer 192.168.1.99:3000"), repo.calls);
    }

    @Test
    public void FR_DISC_03_findHubsTriesAddressesInOrderAndFillsTheFirstThatAnswers() {
        FakeRepository repo = new FakeRepository();
        repo.unreachable.add("10.8.0.2");
        List<HubScanner.Found> sinks = new ArrayList<>();
        List<Runnable> timers = new ArrayList<>();
        ServerSetupViewModel vm = setup(repo, manualScanner(sinks, timers));
        vm.scanForHubs();
        assertTrue(vm.scanning().getValue());
        assertEquals(ctx.getString(R.string.setup_scanning), vm.status().getValue().message.resolve(ctx));
        sinks.get(0).onFound("Nexus", List.of("10.8.0.2", "192.168.1.20"), 3000); // VPN address first
        timers.remove(0).run();
        assertFalse(vm.scanning().getValue());
        List<HubScanner.Hub> hubs = vm.scanResults().getValue().take();
        assertEquals(1, hubs.size());

        vm.choose(hubs.get(0));
        assertEquals(List.of("health 10.8.0.2:3000", "health 192.168.1.20:3000"), repo.calls);
        assertEquals(ServerConfig.of("192.168.1.20", 3000), vm.prefill().getValue().take());
        assertTrue(vm.status().getValue().ok);
    }

    @Test
    public void FR_DISC_03_findHubsWithNothingFoundSaysSo() {
        List<Runnable> timers = new ArrayList<>();
        ServerSetupViewModel vm = setup(new FakeRepository(), manualScanner(new ArrayList<>(), timers));
        vm.scanForHubs();
        timers.remove(0).run();
        assertTrue(vm.scanResults().getValue().take().isEmpty());
        assertEquals(ctx.getString(R.string.setup_scan_none), vm.status().getValue().message.resolve(ctx));
    }

    @Test
    public void FR_UI_07_serverStatusShowsInTheBannerWhileOnline() {
        Payloads.Status degraded = new Payloads.Status();
        degraded.status = "degraded";
        Payloads.Status down = new Payloads.Status();
        down.status = "shutting_down";
        Payloads.Status ok = new Payloads.Status();
        ok.status = "ok";
        assertFalse(ConnectionBanner.of(ConnectionState.ONLINE, ok).visible);
        assertEquals(R.string.banner_degraded, ConnectionBanner.of(ConnectionState.ONLINE, degraded).text);
        assertTrue(ConnectionBanner.of(ConnectionState.ONLINE, degraded).error);
        assertEquals(R.string.banner_shutting_down, ConnectionBanner.of(ConnectionState.ONLINE, down).text);
        assertEquals("the socket state wins when not online",
                R.string.banner_reconnecting, ConnectionBanner.of(ConnectionState.RECONNECTING, down).text);
    }

    @Test
    public void FR_CMD_07_conflictShowsADedicatedMessage() {
        NexusApiException conflict = new NexusApiException(409, "CONFLICT", "Idempotency key reused",
                Map.of("commandId", "cmd_01JF8Z3W5Q9V2K7M4N6P8R0001"));
        assertEquals(ctx.getString(R.string.error_command_conflict), Errors.of(conflict).resolve(ctx));
    }

    static DiscoveryCandidate candidate(String id, String name) {
        return Json.fromJson("{\"id\":\"" + id + "\",\"source\":\"simulator\",\"name\":\"" + name + "\","
                + "\"type\":\"plug\",\"connection\":\"simulator\",\"capabilities\":[],\"adapterConfig\":{},"
                + "\"discoveredAt\":\"2026-12-23T10:15:01.123Z\",\"status\":\"pending\"}", DiscoveryCandidate.class);
    }

    @Test
    public void FR_DISC_05_discoveryListsScansApprovesAndRejects() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.candidates.add(candidate("cand_01JF8Z3W5Q9V2K7M4N6P8R0001", "Plug A"));
        repo.candidates.add(candidate("cand_01JF8Z3W5Q9V2K7M4N6P8R0002", "Plug B"));
        DiscoveryViewModel vm = new DiscoveryViewModel(repo, Runnable::run);
        vm.start();
        vm.start();
        assertEquals(List.of("candidates"), repo.calls);
        assertEquals(2, vm.items().getValue().size());
        vm.scan();
        assertTrue(repo.calls.contains("scan"));

        vm.approve(vm.items().getValue().get(0), "Desk plug");
        assertTrue(repo.calls.contains("approve cand_01JF8Z3W5Q9V2K7M4N6P8R0001 Desk plug"));
        assertEquals(ctx.getString(R.string.discovery_approved, "Desk plug"), vm.message().getValue().take().resolve(ctx));
        assertNotNull("the approved device is in the store", repo.store.snapshot().device("dev_01JF8Z3W5Q9V2K7M4N6P8R0010"));
        assertEquals(1, vm.items().getValue().size());

        vm.reject(vm.items().getValue().get(0));
        assertTrue(repo.calls.contains("reject cand_01JF8Z3W5Q9V2K7M4N6P8R0002"));
        assertTrue(vm.items().getValue().isEmpty());

        repo.failNext = new NexusApiException(404, "NOT_FOUND", "Candidate not found", null);
        vm.reject(candidate("cand_01JF8Z3W5Q9V2K7M4N6P8R0003", "Gone"));
        assertEquals("Candidate not found", vm.message().getValue().take().resolve(ctx));
    }

    @Test
    public void FR_CMD_05_commandHistoryPagesUntilNoCursor() {
        FakeRepository repo = FakeRepository.withDevices();
        CommandPage first = new CommandPage();
        first.items = List.of(TestData.command("cmd_01JF8Z3W5Q9V2K7M4N6P8R0003", "succeeded", null),
                TestData.command("cmd_01JF8Z3W5Q9V2K7M4N6P8R0002", "failed", "Device is offline"));
        first.nextCursor = "cmd_01JF8Z3W5Q9V2K7M4N6P8R0002";
        CommandPage second = new CommandPage();
        second.items = List.of(TestData.command("cmd_01JF8Z3W5Q9V2K7M4N6P8R0001", "succeeded", null));
        repo.historyPages.add(first);
        repo.historyPages.add(second);
        CommandHistoryViewModel vm = new CommandHistoryViewModel(repo, Runnable::run);
        vm.init(TestData.LIGHT);
        vm.init(TestData.LIGHT); // rotation: no reload
        assertEquals(2, vm.items().getValue().size());
        assertTrue(vm.hasMore().getValue());
        vm.loadMore();
        assertEquals(3, vm.items().getValue().size());
        assertFalse(vm.hasMore().getValue());
        vm.loadMore(); // no cursor: nothing
        assertEquals(List.of("null", "cmd_01JF8Z3W5Q9V2K7M4N6P8R0002"), repo.historyCursors);
    }
}
