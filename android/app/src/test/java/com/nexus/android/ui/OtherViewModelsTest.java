package com.nexus.android.ui;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.nexus.android.R;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.testing.TestData;
import com.nexus.android.ui.add.AddDeviceViewModel;
import com.nexus.android.ui.events.EventsViewModel;
import com.nexus.android.ui.groups.GroupsViewModel;
import com.nexus.android.ui.setup.ServerSetupViewModel;
import com.nexus.core.ConnectivityException;
import com.nexus.core.NexusApiException;
import java.io.IOException;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class OtherViewModelsTest {
    private final Context ctx = ApplicationProvider.getApplicationContext();

    @Test
    public void SRS_8_2_serverSetupValidatesTestsAndSaves() {
        FakeRepository repo = new FakeRepository();
        ServerSetupViewModel vm = new ServerSetupViewModel(repo, Runnable::run, com.nexus.android.system.HubScanner.none((t, d) -> () -> {}));
        vm.testConnection("256.1.1.1", "3000");
        assertEquals("Invalid IPv4 address", vm.status().getValue().message.resolve(ctx));
        assertTrue(repo.calls.isEmpty());

        vm.testConnection(" 192.168.1.20 ", "3000");
        assertTrue(repo.calls.contains("health 192.168.1.20:3000"));
        assertTrue(vm.status().getValue().ok);
        assertEquals(ctx.getString(R.string.setup_ok, "0.1.0"), vm.status().getValue().message.resolve(ctx));

        repo.healthError = new ConnectivityException(new IOException("no route"));
        vm.testConnection("10.0.0.9", "3000");
        assertFalse(vm.status().getValue().ok);
        assertEquals(ctx.getString(R.string.error_unreachable), vm.status().getValue().message.resolve(ctx));

        vm.save("10.0.0.9", "abc");
        assertFalse(repo.calls.contains("saveServer 10.0.0.9:3000"));
        vm.save("10.0.0.9", "3000");
        assertEquals("10.0.0.9:3000", repo.server.display());
        assertEquals(Boolean.FALSE, vm.saved().getValue().take());
    }

    @Test
    public void FR_SIM_02_addDeviceFromServerProfile() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.profiles = List.of(TestData.lightProfile());
        AddDeviceViewModel vm = new AddDeviceViewModel(repo, Runnable::run);
        vm.loadProfiles();
        assertEquals(1, vm.profiles().getValue().size());
        vm.create(vm.profiles().getValue().get(0), "Desk lamp");
        assertTrue(repo.calls.contains("createDevice Desk lamp"));
        assertEquals("dev_01JF8Z3W5Q9V2K7M4N6P8R0009", vm.created().getValue().take());

        repo.failNext = new NexusApiException(422, "ADAPTER_UNAVAILABLE", "Adapter not available", null);
        vm.create(TestData.lightProfile(), "x");
        assertEquals("Adapter not available", vm.error().getValue().resolve(ctx));
        assertFalse(vm.busy().getValue());
    }

    @Test
    public void FR_DEV_07_groupsCrudAndMembers() {
        FakeRepository repo = FakeRepository.withDevices();
        GroupsViewModel vm = new GroupsViewModel(repo, Runnable::run);
        vm.groups().observeForever(g -> {});
        vm.error().observeForever(e -> {});
        vm.create("  Kitchen ");
        assertTrue(repo.calls.contains("createGroup Kitchen"));
        assertEquals(2, vm.groups().getValue().size());
        vm.rename(TestData.GROUP, "Upstairs");
        vm.setMembers(TestData.GROUP, List.of(TestData.SENSOR));
        assertTrue(repo.calls.contains("members [" + TestData.SENSOR + "]"));
        vm.delete(TestData.GROUP);
        assertEquals(1, vm.groups().getValue().size());
        assertEquals(2, vm.devices().size());
        repo.failNext = new NexusApiException(409, "CONFLICT", "A group with that name exists", null);
        vm.create("Kitchen");
        assertEquals("A group with that name exists", vm.error().getValue().take().resolve(ctx));
    }

    @Test
    public void FR_LOG_04_eventsLoadMoreUntilNoCursor() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.eventPages.add(TestData.events(0, 50, "evt_cursor_1"));
        repo.eventPages.add(TestData.events(50, 10, null));
        EventsViewModel vm = new EventsViewModel(repo, Runnable::run);
        vm.start();
        assertEquals(50, vm.items().getValue().size());
        assertTrue(vm.hasMore().getValue());
        vm.loadMore();
        assertEquals(60, vm.items().getValue().size());
        assertFalse(vm.hasMore().getValue());
        assertEquals(List.of("null", "evt_cursor_1"), repo.eventCursors);
        vm.loadMore(); // no cursor: nothing to fetch
        assertEquals(2, repo.eventCursors.size());
        vm.start(); // already started (e.g. rotation): no reload
        assertEquals(2, repo.eventCursors.size());
        assertNotNull(vm.deviceName(TestData.LIGHT));
    }
}
