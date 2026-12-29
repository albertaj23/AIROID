package com.nexus.android.ui;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.nexus.android.R;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.testing.TestData;
import com.nexus.android.ui.detail.DeviceDetailViewModel;
import com.nexus.core.ConnectivityException;
import com.nexus.core.NexusApiException;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.DeviceState;
import com.nexus.core.present.DevicePresenter;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.Map;
import java.util.Queue;
import java.util.concurrent.Executor;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class DeviceDetailViewModelTest {
    private final Context ctx = ApplicationProvider.getApplicationContext();
    private FakeRepository repo;
    private DeviceDetailViewModel vm;

    @Before
    public void setUp() {
        repo = FakeRepository.withDevices();
        vm = new DeviceDetailViewModel(repo, Runnable::run);
        vm.init(TestData.LIGHT);
        vm.device().observeForever(d -> {});
        vm.sending().observeForever(s -> {});
        vm.commandError().observeForever(e -> {});
    }

    @Test
    public void FR_UI_05_commandSendsSet() {
        vm.send("brightness", 80L);
        assertEquals(1, repo.commands.size());
        assertEquals("set", repo.commands.get(0).type);
        assertEquals("brightness", repo.commands.get(0).capability);
        assertEquals(80L, repo.commands.get(0).value);
        assertNull(vm.commandError().getValue());
        assertTrue(vm.sending().getValue().isEmpty());
    }

    @Test
    public void FR_UI_05_toggleSendsToggle() {
        vm.toggle("power");
        assertEquals("toggle", repo.commands.get(0).type);
        assertNull(repo.commands.get(0).value);
    }

    @Test
    public void FR_UI_04_sendingIsShownWhileTheRequestIsInFlight() {
        Queue<Runnable> queued = new ArrayDeque<>();
        Executor manual = queued::add;
        DeviceDetailViewModel slow = new DeviceDetailViewModel(repo, manual);
        slow.init(TestData.LIGHT);
        slow.sending().observeForever(s -> {});
        slow.send("brightness", 10L);
        assertTrue(slow.sending().getValue().contains("brightness"));
        queued.poll().run();
        assertTrue(slow.sending().getValue().isEmpty());
    }

    @Test
    public void FR_UI_04_pendingWhileDesiredDiffersFromReportedThenLiveUpdate() {
        DeviceState pending = state(8, 40L, Map.of("brightness", 80L));
        repo.store.applyState(pending);
        Device d = vm.device().getValue();
        assertTrue(DevicePresenter.isPending(d, "brightness"));
        repo.store.applyState(state(9, 80L, Map.of())); // device confirmed: live update from the store
        d = vm.device().getValue();
        assertEquals(9, d.state.version);
        assertEquals(80L, d.state.reported.get("brightness"));
        assertTrue(!DevicePresenter.isPending(d, "brightness"));
    }

    @Test
    public void FR_CMD_04_failedRecordShowsErrorMessage() {
        repo.commandResponse = TestData.command("cmd_01JF8Z3W5Q9V2K7M4N6P8R0002", "failed", "Device is offline");
        vm.send("power", true);
        assertEquals("Device is offline", vm.commandError().getValue().resolve(ctx));
        repo.commandResponse = null; // next command succeeds and clears the error
        vm.send("power", false);
        assertNull(vm.commandError().getValue());
    }

    @Test
    public void FR_CMD_03_rejectedCommandShowsServerMessage() {
        repo.commandError = new NexusApiException(422, "VALUE_OUT_OF_RANGE", "brightness must be between 0 and 100", null);
        vm.send("brightness", 500L);
        assertEquals("brightness must be between 0 and 100", vm.commandError().getValue().resolve(ctx));
        assertTrue(vm.sending().getValue().isEmpty());
    }

    @Test
    public void FR_UI_07_unreachableHubShowsConnectivityHint() {
        repo.commandError = new ConnectivityException(new IOException("timeout"));
        vm.send("power", true);
        assertEquals(ctx.getString(R.string.error_unreachable), vm.commandError().getValue().resolve(ctx));
    }

    @Test
    public void FR_CMD_07_acceptedCommandResolvesFromCommandResult() {
        String id = "cmd_01JF8Z3W5Q9V2K7M4N6P8R0003";
        repo.commandResponse = TestData.command(id, "pending", null); // HTTP 202
        vm.send("brightness", 70L);
        assertNull(vm.commandError().getValue());
        repo.emitCommandResult(TestData.command("cmd_01JF8Z3W5Q9V2K7M4N6P8R0099", "failed", "someone else's"));
        assertNull("results for other commands are ignored", vm.commandError().getValue());
        CommandRecord timedOut = TestData.command(id, "timed_out", "Device did not answer in time");
        repo.emitCommandResult(timedOut);
        assertEquals("Device did not answer in time", vm.commandError().getValue().resolve(ctx));
    }

    @Test
    public void FR_CMD_07_acceptedCommandSucceedsLater() {
        String id = "cmd_01JF8Z3W5Q9V2K7M4N6P8R0004";
        repo.commandResponse = TestData.command("cmd_01JF8Z3W5Q9V2K7M4N6P8R0005", "failed", "boom");
        vm.send("power", true);
        assertNotNull(vm.commandError().getValue());
        repo.commandResponse = TestData.command(id, "pending", null);
        vm.send("power", false);
        repo.emitCommandResult(TestData.command(id, "succeeded", null));
        assertNull(vm.commandError().getValue());
    }

    @Test
    public void FR_DEV_04_editSendsOnlyChangedFields() {
        vm.update("Reading Lamp", "light", "room=bedroom");
        assertTrue(repo.calls.contains("updateDevice Reading Lamp"));
        repo.calls.clear();
        vm.update("Bedroom Light", "light", "room=bedroom");
        assertTrue("unchanged form sends nothing", repo.calls.isEmpty());
        vm.message().observeForever(m -> {});
        vm.update("X", "light", "no equals sign");
        assertTrue(vm.message().getValue().peek().resolve(ctx).contains("Line 1"));
    }

    @Test
    public void FR_DEV_05_removeDeletesAndCloses() {
        vm.remove();
        assertTrue(repo.calls.contains("deleteDevice " + TestData.LIGHT));
        assertEquals(Boolean.TRUE, vm.removed().getValue().take());
        assertNull(vm.device().getValue());
    }

    @Test
    public void FR_SIM_05_simulatorToggle() {
        vm.setSimulatorOnline(false);
        assertTrue(repo.calls.contains("simOnline false"));
    }

    private static DeviceState state(long version, long brightness, Map<String, Object> desired) {
        DeviceState s = new DeviceState();
        s.deviceId = TestData.LIGHT;
        s.version = version;
        Map<String, Object> reported = new HashMap<>(TestData.light().state.reported);
        reported.put("brightness", brightness);
        s.reported = reported;
        s.desired = desired;
        return s;
    }
}
