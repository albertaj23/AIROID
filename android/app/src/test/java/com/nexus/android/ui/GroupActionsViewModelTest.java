package com.nexus.android.ui;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.testing.TestData;
import com.nexus.android.ui.groups.GroupRow;
import com.nexus.android.ui.groups.GroupsViewModel;
import com.nexus.core.NexusApiException;
import com.nexus.core.dto.CommandRecord;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;

/** AND-005: group action state machine (results by realtime, polling fallback, early results, errors). */
@RunWith(AndroidJUnit4.class)
public class GroupActionsViewModelTest {

    private static GroupRow bedroom(GroupsViewModel vm) {
        return vm.rows().getValue().get(0);
    }

    @Test
    public void FR_DEV_07_pollingFinishesMembersWhoseRealtimeResultWasMissed() {
        FakeRepository repo = FakeRepository.withDevices();
        GroupsViewModel vm = new GroupsViewModel(repo, Runnable::run);
        vm.rows().observeForever(r -> {});
        vm.runAction(TestData.GROUP, "power", true);
        assertTrue(vm.hasPending());
        assertEquals("0 of 1 done · 1 waiting", bedroom(vm).run.summary());
        String id = bedroom(vm).run.pendingCommandIds().get(0);
        repo.commandRecords.put(id, TestData.command(id, "succeeded", null));
        vm.pollPending();
        assertFalse(vm.hasPending());
        assertEquals("1 of 1 done", bedroom(vm).run.summary());
    }

    @Test
    public void FR_DEV_07_aResultThatArrivesBeforeTheResponseIsNotLost() {
        FakeRepository repo = FakeRepository.withDevices();
        GroupsViewModel vm = new GroupsViewModel(repo, Runnable::run);
        vm.rows().observeForever(r -> {});
        repo.emitCommandResult(TestData.command("cmd_01JF8Z3W5Q9V2K7M4N6P8R00A0", "succeeded", null));
        vm.runAction(TestData.GROUP, "power", true);
        assertFalse(vm.hasPending());
        assertEquals("1 of 1 done", bedroom(vm).run.summary());
    }

    @Test
    public void FR_DEV_07_aRejectedGroupCommandReportsTheHubMessage() {
        FakeRepository repo = FakeRepository.withDevices();
        GroupsViewModel vm = new GroupsViewModel(repo, Runnable::run);
        vm.rows().observeForever(r -> {});
        vm.error().observeForever(e -> {});
        repo.failNext = new NexusApiException(404, "NOT_FOUND", "Group not found", null);
        vm.runAction(TestData.GROUP, "power", true);
        assertEquals("Group not found", vm.error().getValue().take().resolve(androidx.test.core.app.ApplicationProvider.getApplicationContext()));
        assertEquals(null, bedroom(vm).run);
        assertFalse(bedroom(vm).sending);
    }
}
