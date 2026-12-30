package com.nexus.android.ui.events;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.nexus.android.R;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.testing.TestData;
import com.nexus.core.Json;
import com.nexus.core.dto.CommandRequest;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.EventPage;
import com.nexus.core.dto.EventRecord;
import com.nexus.core.present.ActivityFeed;
import com.nexus.core.present.ActivityRetry;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.Set;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Activity's ViewModel (FR-LOG-04, FR-CMD-05): paging, chips, access while open, and Try again. */
@RunWith(AndroidJUnit4.class)
public class ActivityViewModelTest {
    private static final long NOW = Instant.parse("2026-12-30T12:00:00Z").toEpochMilli();
    private static final ZoneId LONDON = ZoneId.of("Europe/London");
    private static final String NET = "net_01JF8Z3W5Q9V2K7M4N6P8R0001";
    private static final String LOCK = "dev_01JF8Z3W5Q9V2K7M4N6P8R0009";

    private static String ev(String id, String type, String device, String payload, String at) {
        return "{\"id\":\"" + id + "\",\"type\":\"" + type + "\",\"deviceId\":\"" + device
                + "\",\"actor\":{\"id\":\"usr_1\",\"username\":\"Priya\"},\"payload\":" + payload
                + ",\"timestamp\":\"" + at + "\"}";
    }

    private static EventPage page(String cursor, String... events) {
        String next = cursor == null ? "" : ",\"nextCursor\":\"" + cursor + "\"";
        return Json.fromJson("{\"items\":[" + String.join(",", events) + "]" + next + "}", EventPage.class);
    }

    private static final String FAILED_SET = "{\"capability\":\"brightness\",\"commandType\":\"set\",\"value\":70,"
            + "\"status\":\"failed\",\"error\":{\"code\":\"ADAPTER_TIMEOUT\",\"message\":\"x\"}}";
    private static final String CHANGE = "{\"changed\":[\"power\"],\"values\":{\"power\":true}}";

    private static EventsViewModel vm(FakeRepository repo) {
        EventsViewModel vm = new EventsViewModel(repo, Runnable::run, () -> NOW, LONDON);
        vm.days().observeForever(days -> { });
        vm.allowed().observeForever(a -> { });
        return vm;
    }

    private static int lines(List<ActivityFeed.Day> days) {
        int n = 0;
        for (ActivityFeed.Day d : days) n += d.lines.size();
        return n;
    }

    @Test
    public void FR_LOG_04_pagesAppendUntilTheLastCursor() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.eventPages.add(page("c1", ev("evt_1", "device.state_changed", TestData.LIGHT, CHANGE, "2026-12-30T11:00:00Z")));
        repo.eventPages.add(page(null, ev("evt_2", "device.state_changed", TestData.LIGHT, CHANGE, "2026-12-29T11:00:00Z")));
        EventsViewModel vm = vm(repo);
        vm.start();
        assertEquals(1, vm.items().getValue().size());
        assertTrue(vm.hasMore().getValue());
        vm.loadMore();
        assertEquals(2, vm.items().getValue().size());
        assertFalse(vm.hasMore().getValue());
        assertEquals(List.of("null", "c1"), repo.eventCursors);
        assertEquals(2, lines(vm.days().getValue()));
        assertEquals(2, vm.days().getValue().size());
    }

    @Test
    public void FR_LOG_04_chipsNarrowToProblemsAndBack() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.eventPages.add(page(null,
                ev("evt_1", "device.state_changed", TestData.LIGHT, CHANGE, "2026-12-30T11:00:00Z"),
                ev("evt_2", "command.failed", TestData.LIGHT, FAILED_SET, "2026-12-30T10:00:00Z")));
        EventsViewModel vm = vm(repo);
        vm.start();
        assertEquals(2, lines(vm.days().getValue()));
        vm.setFilter(com.nexus.core.present.ActivityWords.PROBLEM);
        assertEquals(1, lines(vm.days().getValue()));
        assertTrue(vm.days().getValue().get(0).lines.get(0).event.type.equals("command.failed"));
        assertEquals("problem", vm.filter().getValue());
        vm.setFilter(null);
        assertEquals(2, lines(vm.days().getValue()));
    }

    @Test
    public void FR_LOG_04_foldedChangesAreOneLine() {
        FakeRepository repo = FakeRepository.withDevices();
        String change = "{\"capability\":\"brightness\",\"value\":%d}";
        repo.eventPages.add(page(null,
                ev("evt_3", "command.succeeded", TestData.LIGHT, String.format(change, 70), "2026-12-30T11:00:20Z"),
                ev("evt_2", "command.succeeded", TestData.LIGHT, String.format(change, 64), "2026-12-30T11:00:12Z"),
                ev("evt_1", "command.succeeded", TestData.LIGHT, String.format(change, 52), "2026-12-30T11:00:00Z")));
        EventsViewModel vm = vm(repo);
        vm.start();
        List<ActivityFeed.Line> lines = vm.days().getValue().get(0).lines;
        assertEquals(1, lines.size());
        assertEquals(3, lines.get(0).events.size());
    }

    @Test
    public void FR_LOG_04_accessRemovedWhileOpenClearsTheScreenAndComesBack() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.selected.setValue(NET);
        repo.eventPages.add(page(null, ev("evt_1", "device.state_changed", TestData.LIGHT, CHANGE, "2026-12-30T11:00:00Z")));
        EventsViewModel vm = vm(repo);
        vm.start();
        assertEquals(1, vm.items().getValue().size());
        assertTrue(vm.allowed().getValue());

        repo.activityHidden.setValue(Set.of(NET));
        assertFalse(vm.allowed().getValue());
        assertTrue(vm.items().getValue().isEmpty());
        assertTrue(vm.days().getValue().isEmpty());
        assertEquals("no page is asked for while it is hidden", 1, repo.eventCursors.size());

        repo.eventPages.add(page(null, ev("evt_2", "device.state_changed", TestData.LIGHT, CHANGE, "2026-12-30T11:05:00Z")));
        repo.activityHidden.setValue(Set.of());
        assertTrue(vm.allowed().getValue());
        assertEquals(2, repo.eventCursors.size());
        assertEquals(1, vm.items().getValue().size());
    }

    @Test
    public void FR_LOG_04_hiddenNetworkEventsAreLeftOut() {
        FakeRepository repo = new FakeRepository();
        Device lamp = TestData.light();
        lamp.networkId = NET;
        repo.store.applySnapshot(List.of(lamp, TestData.sensor()), repo.store.snapshotMarker());
        repo.eventPages.add(page(null,
                ev("evt_1", "device.state_changed", TestData.LIGHT, CHANGE, "2026-12-30T11:00:00Z"),
                ev("evt_2", "device.state_changed", TestData.SENSOR, CHANGE, "2026-12-30T11:00:00Z")));
        EventsViewModel vm = vm(repo);
        vm.start();
        assertEquals(2, lines(vm.days().getValue()));
        repo.activityHidden.setValue(Set.of(NET));
        assertEquals("the lamp's network hides activity; the sensor's events stay", 1, lines(vm.days().getValue()));
    }

    @Test
    public void FR_CMD_05_tryAgainSendsANewCommand() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.eventPages.add(page(null, ev("evt_2", "command.failed", TestData.LIGHT, FAILED_SET, "2026-12-30T10:00:00Z")));
        EventsViewModel vm = vm(repo);
        vm.start();
        EventRecord failed = vm.items().getValue().get(0);
        ActivityRetry.Retry retry = vm.retryFor(failed);
        assertNotNull(retry);
        assertFalse(retry.confirm());
        vm.send(TestData.LIGHT, retry.request());
        assertEquals(1, repo.commands.size());
        CommandRequest sent = repo.commands.get(0);
        assertEquals("set", sent.type);
        assertEquals("brightness", sent.capability);
        assertNull("a fresh key is made by the command path", sent.idempotencyKey);
        android.content.Context ctx = androidx.test.core.app.ApplicationProvider.getApplicationContext();
        assertEquals(ctx.getString(R.string.activity_retry_done), vm.message().getValue().take().resolve(ctx));
    }

    @Test
    public void FR_CMD_05_tryAgainSaysWhatCameOfIt() {
        android.content.Context ctx = androidx.test.core.app.ApplicationProvider.getApplicationContext();
        FakeRepository repo = FakeRepository.withDevices();
        EventsViewModel vm = vm(repo);
        java.util.Map<String, Integer> says = java.util.Map.of(
                "succeeded", R.string.activity_retry_done,
                "pending", R.string.activity_sent_again,
                "failed", R.string.activity_retry_failed,
                "timed_out", R.string.activity_retry_failed,
                "rejected", R.string.activity_retry_failed);
        says.forEach((status, text) -> {
            repo.commandResponse = TestData.command("cmd_01JF8Z3W5Q9V2K7M4N6P8R0001", status, null);
            vm.send(TestData.LIGHT, CommandRequest.set("power", true));
            assertEquals(status, ctx.getString(text), vm.message().getValue().take().resolve(ctx));
        });
    }

    @Test
    public void FR_CMD_05_aSecondTapWhileSendingSendsNothing() {
        FakeRepository repo = FakeRepository.withDevices();
        List<Runnable> waiting = new java.util.ArrayList<>();
        EventsViewModel vm = new EventsViewModel(repo, waiting::add, () -> NOW, LONDON);
        vm.send(TestData.LIGHT, CommandRequest.toggle("power"));
        vm.send(TestData.LIGHT, CommandRequest.toggle("power"));
        assertEquals(1, waiting.size());
        waiting.remove(0).run();
        assertEquals(1, repo.commands.size());
        vm.send(TestData.LIGHT, CommandRequest.toggle("power"));
        assertEquals("possible again once it has ended", 1, waiting.size());
    }

    @Test
    public void FR_CMD_05_tryAgainOnlyForADeviceTheSenderCanControlNow() {
        FakeRepository repo = FakeRepository.withDevices();
        String gone = "dev_01JF8Z3W5Q9V2K7M4N6P8R0077";
        repo.eventPages.add(page(null, ev("evt_2", "command.failed", gone, FAILED_SET, "2026-12-30T10:00:00Z")));
        EventsViewModel vm = vm(repo);
        vm.start();
        assertNull("a removed device", vm.retryFor(vm.items().getValue().get(0)));
    }

    @Test
    public void FR_CMD_05_anUnlockAsksFirstAndALockIsNeverToggled() {
        FakeRepository repo = FakeRepository.withDevices();
        Device door = Json.fromJson("{\"id\":\"" + LOCK + "\",\"name\":\"Front door\",\"type\":\"lock\",\"status\":\"online\","
                + "\"connection\":\"simulator\",\"capabilities\":[{\"name\":\"locked\",\"type\":\"boolean\",\"writable\":true}],"
                + "\"groupIds\":[],\"rev\":1,\"createdAt\":\"2026-12-23T10:15:10.123Z\",\"updatedAt\":\"2026-12-23T10:15:20.123Z\"}", Device.class);
        repo.store.applySnapshot(List.of(door), repo.store.snapshotMarker());
        repo.eventPages.add(page(null,
                ev("evt_1", "command.failed", LOCK, "{\"capability\":\"locked\",\"commandType\":\"set\",\"value\":false,"
                        + "\"error\":{\"code\":\"ADAPTER_TIMEOUT\",\"message\":\"x\"}}", "2026-12-30T10:00:00Z"),
                ev("evt_2", "command.failed", LOCK, "{\"capability\":\"locked\",\"commandType\":\"toggle\","
                        + "\"error\":{\"code\":\"ADAPTER_TIMEOUT\",\"message\":\"x\"}}", "2026-12-30T10:01:00Z")));
        EventsViewModel vm = vm(repo);
        vm.start();
        List<EventRecord> items = vm.items().getValue();
        ActivityRetry.Retry unlock = vm.retryFor(items.get(0));
        assertNotNull(unlock);
        assertTrue("an unlock asks first", unlock.confirm());
        assertNull("a toggle on a lock is never offered", vm.retryFor(items.get(1)));
    }

    @Test
    public void FR_LOG_04_failedFirstPageShowsAnErrorAndCanBeTriedAgain() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.failNext = new com.nexus.core.ConnectivityException(new java.io.IOException("no route"));
        EventsViewModel vm = vm(repo);
        vm.start();
        assertTrue(vm.failed().getValue());
        repo.eventPages.add(page(null, ev("evt_1", "device.state_changed", TestData.LIGHT, CHANGE, "2026-12-30T11:00:00Z")));
        vm.refresh();
        assertFalse(vm.failed().getValue());
        assertEquals(1, vm.items().getValue().size());
    }
}
