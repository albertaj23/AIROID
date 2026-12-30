package com.nexus.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.content.Context;
import android.content.Intent;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ListView;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.TextView;
import androidx.appcompat.app.AlertDialog;
import androidx.recyclerview.widget.RecyclerView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.google.android.material.chip.Chip;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.testing.TestApp;
import com.nexus.android.testing.TestData;
import com.nexus.android.ui.add.AddDeviceActivity;
import com.nexus.android.ui.detail.DeviceDetailActivity;
import com.nexus.android.ui.events.EventsActivity;
import com.nexus.android.ui.groups.GroupChoice;
import com.nexus.android.ui.groups.GroupsActivity;
import com.nexus.android.ui.groups.MoveConfirm;
import com.nexus.core.Json;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.EventPage;
import com.nexus.core.dto.GroupCommandResponse;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.shadows.ShadowDialog;

/** AND-005 (ADR-0011): single-choice group picker, move confirmation, group actions and live per-member results. */
@RunWith(AndroidJUnit4.class)
public class GroupsScreensTest {
    private final Context ctx = ApplicationProvider.getApplicationContext();

    private static void idle() {
        shadowOf(Looper.getMainLooper()).idle();
    }

    private static <T extends View> List<T> find(View root, Class<T> type) {
        List<T> out = new ArrayList<>();
        if (type.isInstance(root)) out.add(type.cast(root));
        if (root instanceof ViewGroup) {
            ViewGroup g = (ViewGroup) root;
            for (int i = 0; i < g.getChildCount(); i++) out.addAll(find(g.getChildAt(i), type));
        }
        return out;
    }

    private static FakeRepository twoGroups() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.store.applyGroupChange(TestData.KITCHEN, TestData.kitchen(), false);
        return repo;
    }

    private static AlertDialog dialog() {
        return (AlertDialog) ShadowDialog.getLatestDialog();
    }

    private static void layout(RecyclerView list) {
        list.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(2400, View.MeasureSpec.EXACTLY));
        list.layout(0, 0, 1080, 2400);
    }

    /** The row of the group at {@code position} (sorted by name: Bedroom, Kitchen), laid out. */
    private static View row(GroupsActivity a, int position) {
        RecyclerView list = a.findViewById(R.id.groups);
        layout(list);
        View v = list.getChildAt(position);
        assertNotNull("group row " + position, v);
        return v;
    }

    private static List<String> radioLabels(RadioGroup g) {
        List<String> out = new ArrayList<>();
        for (RadioButton b : find(g, RadioButton.class)) out.add(b.getText().toString());
        return out;
    }

    private static String text(View row, int id) {
        return ((TextView) row.findViewById(id)).getText().toString();
    }

    private static android.view.MenuItem menuItem(int id) {
        return new org.robolectric.fakes.RoboMenuItem(id);
    }

    // ------------------------------------------------------------------ single-choice picker

    @Test
    public void FR_DEV_07_pickerIsSingleChoiceWithNoGroupFirst() {
        TestApp.install(twoGroups());
        try (ActivityScenario<AddDeviceActivity> s = ActivityScenario.launch(AddDeviceActivity.class)) {
            s.onActivity(a -> {
                RadioGroup picker = a.findViewById(R.id.group_choice);
                assertEquals(List.of("No group", "Bedroom", "Kitchen"), radioLabels(picker));
                assertNull("nothing picked means No group", GroupChoice.selected(picker));
                picker.check(picker.getChildAt(2).getId());
                assertEquals(TestData.KITCHEN, GroupChoice.selected(picker));
                picker.check(picker.getChildAt(1).getId());
                assertEquals(TestData.GROUP, GroupChoice.selected(picker));
                assertFalse(((RadioButton) picker.getChildAt(2)).isChecked());
                picker.check(picker.getChildAt(0).getId());
                assertNull(GroupChoice.selected(picker));
            });
        }
    }

    @Test
    public void FR_DEV_07_addDeviceSendsTheChosenGroupOrNone() {
        FakeRepository repo = twoGroups();
        repo.profiles = List.of(TestData.lightProfile());
        TestApp.install(repo);
        try (ActivityScenario<AddDeviceActivity> s = ActivityScenario.launch(AddDeviceActivity.class)) {
            s.onActivity(a -> {
                idle();
                a.findViewById(R.id.create).performClick();
                idle();
                assertNull("No group sends no groupIds", repo.lastCreate.groupIds);
            });
        }
        try (ActivityScenario<AddDeviceActivity> s = ActivityScenario.launch(AddDeviceActivity.class)) {
            s.onActivity(a -> {
                idle();
                RadioGroup picker = a.findViewById(R.id.group_choice);
                picker.check(picker.getChildAt(2).getId());
                a.findViewById(R.id.create).performClick();
                idle();
                assertEquals(List.of(TestData.KITCHEN), repo.lastCreate.groupIds);
            });
        }
    }

    // ------------------------------------------------------------------ move confirmation

    @Test
    public void FR_DEV_07_moveDialogAsksMoveOrCancel() {
        TestApp.install(twoGroups());
        int[] moved = {0};
        int[] cancelled = {0};
        try (ActivityScenario<AddDeviceActivity> s = ActivityScenario.launch(AddDeviceActivity.class)) {
            s.onActivity(a -> {
                MoveConfirm.show(a, "Hall light", "Kitchen", "Living room", () -> moved[0]++, () -> cancelled[0]++);
                AlertDialog d = dialog();
                assertTrue(d.isShowing());
                TextView title = d.findViewById(androidx.appcompat.R.id.alertTitle);
                assertEquals("Move Hall light from Kitchen to Living room?", title.getText().toString());
                assertEquals("Move", d.getButton(AlertDialog.BUTTON_POSITIVE).getText().toString());
                assertEquals("Cancel", d.getButton(AlertDialog.BUTTON_NEGATIVE).getText().toString());
                d.getButton(AlertDialog.BUTTON_NEGATIVE).performClick();
                idle();
                assertEquals(0, moved[0]);
                assertEquals(1, cancelled[0]);

                MoveConfirm.show(a, "Hall light", "Kitchen", "Living room", () -> moved[0]++, () -> cancelled[0]++);
                dialog().getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertEquals(1, moved[0]);
                assertEquals("Move is not also a cancel", 1, cancelled[0]);
            });
        }
    }

    @Test
    public void FR_DEV_07_editDeviceConfirmsAMoveBeforeSaving() {
        FakeRepository repo = twoGroups();
        TestApp.install(repo);
        try (ActivityScenario<DeviceDetailActivity> s = ActivityScenario.launch(DeviceDetailActivity.intent(ctx, TestData.SENSOR))) {
            s.onActivity(a -> {
                a.onOptionsItemSelected(menuItem(R.id.action_edit));
                AlertDialog edit = dialog();
                RadioGroup picker = edit.findViewById(R.id.edit_group);
                assertEquals(List.of("No group", "Bedroom", "Kitchen"), radioLabels(picker));
                assertEquals("the sensor's current group is preselected", TestData.KITCHEN, GroupChoice.selected(picker));

                picker.check(picker.getChildAt(1).getId()); // Bedroom: the sensor moves out of Kitchen
                edit.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                AlertDialog confirm = dialog();
                assertNotEquals(edit, confirm);
                TextView title = confirm.findViewById(androidx.appcompat.R.id.alertTitle);
                assertEquals("Move Hall Sensor from Kitchen to Bedroom?", title.getText().toString());
                assertNull("nothing is saved before the answer", repo.lastUpdate);
                confirm.getButton(AlertDialog.BUTTON_NEGATIVE).performClick();
                idle();
                assertNull("Cancel saves nothing", repo.lastUpdate);

                a.onOptionsItemSelected(menuItem(R.id.action_edit));
                AlertDialog edit2 = dialog();
                RadioGroup picker2 = edit2.findViewById(R.id.edit_group);
                picker2.check(picker2.getChildAt(1).getId());
                edit2.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                dialog().getButton(AlertDialog.BUTTON_POSITIVE).performClick(); // Move
                idle();
                assertEquals(List.of(TestData.GROUP), repo.lastUpdate.groupIds);
            });
        }
    }

    @Test
    public void FR_DEV_07_editDeviceNoGroupNeedsNoConfirmation() {
        FakeRepository repo = twoGroups();
        TestApp.install(repo);
        try (ActivityScenario<DeviceDetailActivity> s = ActivityScenario.launch(DeviceDetailActivity.intent(ctx, TestData.SENSOR))) {
            s.onActivity(a -> {
                a.onOptionsItemSelected(menuItem(R.id.action_edit));
                AlertDialog edit = dialog();
                RadioGroup picker = edit.findViewById(R.id.edit_group);
                picker.check(picker.getChildAt(0).getId());
                edit.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertEquals("No group sends an empty list", List.of(), repo.lastUpdate.groupIds);
            });
        }
    }

    // ------------------------------------------------------------------ member editor

    @Test
    public void FR_DEV_07_memberEditorTagsDevicesInAnotherGroupAndConfirmsTheMove() {
        FakeRepository repo = twoGroups();
        TestApp.install(repo);
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            s.onActivity(a -> {
                row(a, 0).findViewById(R.id.action_manage).performClick();
                dialog().getListView().performItemClick(null, 1, 0); // Members
                idle();
                AlertDialog members = dialog();
                ListView list = members.getListView();
                assertEquals("Bedroom Light", list.getAdapter().getItem(0).toString());
                assertEquals("Hall Sensor (in Kitchen)", list.getAdapter().getItem(1).toString());
                assertTrue(list.isItemChecked(0));

                list.performItemClick(null, 1, 0); // check the Kitchen sensor: asks first
                idle();
                AlertDialog confirm = dialog();
                TextView title = confirm.findViewById(androidx.appcompat.R.id.alertTitle);
                assertEquals("Move Hall Sensor from Kitchen to Bedroom?", title.getText().toString());
                confirm.getButton(AlertDialog.BUTTON_NEGATIVE).performClick(); // Cancel
                idle();
                assertFalse("Cancel leaves it unchecked", list.isItemChecked(1));

                list.performItemClick(null, 1, 0);
                idle();
                dialog().getButton(AlertDialog.BUTTON_POSITIVE).performClick(); // Move
                idle();
                assertTrue(list.isItemChecked(1));
                members.getButton(AlertDialog.BUTTON_POSITIVE).performClick(); // Save
                idle();
                assertTrue(repo.calls.contains("members [" + TestData.LIGHT + ", " + TestData.SENSOR + "]"));
                assertEquals("the moved device left Kitchen at once", List.of(),
                        repo.store.snapshot().groups.get(TestData.KITCHEN).deviceIds);
            });
        }
    }

    // ------------------------------------------------------------------ group actions

    private static GroupCommandResponse response(String groupId, String... items) {
        return Json.fromJson("{\"groupId\":\"" + groupId + "\",\"items\":[" + String.join(",", items) + "]}", GroupCommandResponse.class);
    }

    private static String submitted(String device, String cmd) {
        return "{\"deviceId\":\"" + device + "\",\"outcome\":\"submitted\",\"command\":{\"id\":\"" + cmd + "\",\"deviceId\":\"" + device
                + "\",\"request\":{\"type\":\"set\",\"capability\":\"power\",\"value\":false},\"status\":\"pending\",\"createdAt\":\"2026-12-25T10:00:00.000Z\"}}";
    }

    private static String skipped(String device, String reason) {
        return "{\"deviceId\":\"" + device + "\",\"outcome\":\"skipped\",\"reason\":\"" + reason + "\"}";
    }

    @Test
    public void FR_DEV_07_groupRowsOfferOnlyWhatMembersCanWrite() {
        TestApp.install(twoGroups());
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            s.onActivity(a -> {
                View bedroom = row(a, 0);
                assertEquals(View.VISIBLE, bedroom.findViewById(R.id.action_on).getVisibility());
                assertEquals(View.VISIBLE, bedroom.findViewById(R.id.action_off).getVisibility());
                Chip brightness = bedroom.findViewById(R.id.action_brightness);
                assertEquals(View.VISIBLE, brightness.getVisibility());
                assertEquals("Brightness for 1 light", brightness.getText().toString());
                View kitchen = row(a, 1); // only a read-only sensor
                assertEquals(View.GONE, kitchen.findViewById(R.id.action_on).getVisibility());
                assertEquals(View.GONE, kitchen.findViewById(R.id.action_brightness).getVisibility());
            });
        }
    }

    @Test
    public void FR_DEV_07_groupActionShowsPerMemberResultsThatUpdateAsEachFinishes() {
        FakeRepository repo = FakeRepository.withDevices();
        com.nexus.core.dto.Device porch = TestData.light();
        porch.id = "dev_01JF8Z3W5Q9V2K7M4N6P8R0004";
        porch.name = "Porch light";
        repo.store.applyDevice(porch);
        com.nexus.core.dto.Group g = TestData.group();
        g.deviceIds = List.of(TestData.LIGHT, TestData.SENSOR, porch.id);
        repo.store.applyGroupChange(g.id, g, false);
        repo.groupCommandResponse = response(g.id, submitted(TestData.LIGHT, "cmd_one"),
                skipped(TestData.SENSOR, "no_capability"), submitted(porch.id, "cmd_two"));
        TestApp.install(repo);
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            s.onActivity(a -> {
                row(a, 0).findViewById(R.id.action_off).performClick();
                idle();
                assertEquals(List.of(g.id + " power=false"), repo.groupCommands);
                assertNotNull(repo.groupCommandKeys.get(0));
                View row = row(a, 0);
                assertEquals("0 of 2 done · 2 waiting · 1 skipped", text(row, R.id.summary));
                String lines = text(row, R.id.results);
                assertTrue(lines, lines.contains("Bedroom Light: waiting"));
                assertTrue(lines, lines.contains("Hall Sensor: skipped (no power)"));

                repo.emitCommandResult(TestData.command("cmd_one", "succeeded", null)); // same path as single commands
                idle();
                row = row(a, 0);
                assertEquals("1 of 2 done · 1 waiting · 1 skipped", text(row, R.id.summary));
                assertTrue(text(row, R.id.results).contains("Bedroom Light: done"));

                repo.emitCommandResult(TestData.command("cmd_two", "failed", "device offline"));
                idle();
                row = row(a, 0);
                assertEquals("1 of 2 done · 1 failed (Porch light: device offline) · 1 skipped", text(row, R.id.summary));
                assertTrue(text(row, R.id.results).contains("Porch light: failed (device offline)"));
            });
        }
    }

    @Test
    public void FR_DEV_07_eachGroupActionUsesAFreshKey() {
        FakeRepository repo = twoGroups();
        TestApp.install(repo);
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            s.onActivity(a -> {
                row(a, 0).findViewById(R.id.action_on).performClick();
                idle();
                row(a, 0).findViewById(R.id.action_on).performClick();
                idle();
                assertEquals(2, repo.groupCommandKeys.size());
                assertNotEquals(repo.groupCommandKeys.get(0), repo.groupCommandKeys.get(1));
            });
        }
    }

    @Test
    public void FR_DEV_07_brightnessDialogSendsOneGroupCommand() {
        FakeRepository repo = twoGroups();
        TestApp.install(repo);
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            s.onActivity(a -> {
                row(a, 0).findViewById(R.id.action_brightness).performClick();
                AlertDialog d = dialog();
                com.google.android.material.slider.Slider slider = d.findViewById(R.id.brightness_slider);
                assertEquals(0f, slider.getValueFrom(), 0f);
                assertEquals(100f, slider.getValueTo(), 0f);
                slider.setValue(60f);
                d.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertEquals(List.of(TestData.GROUP + " brightness=60"), repo.groupCommands);
            });
        }
    }

    // ------------------------------------------------------------------ events

    @Test
    public void FR_LOG_04_movedEventsReadWithGroupNames() {
        FakeRepository repo = twoGroups();
        EventPage page = Json.fromJson("{\"items\":["
                + "{\"id\":\"evt_00000000000000000000000001\",\"type\":\"device.moved\",\"deviceId\":\"" + TestData.SENSOR + "\","
                + "\"payload\":{\"fromGroupId\":\"" + TestData.KITCHEN + "\",\"toGroupId\":\"" + TestData.GROUP + "\"},\"timestamp\":\"2026-12-25T10:00:00.000Z\"},"
                + "{\"id\":\"evt_00000000000000000000000002\",\"type\":\"device.moved\",\"deviceId\":\"" + TestData.SENSOR + "\","
                + "\"payload\":{\"fromGroupId\":\"grp_gone\",\"toGroupId\":\"" + TestData.GROUP + "\"},\"timestamp\":\"2026-12-25T10:00:01.000Z\"}]}", EventPage.class);
        repo.eventPages.add(page);
        TestApp.install(repo);
        try (ActivityScenario<EventsActivity> s = ActivityScenario.launch(EventsActivity.class)) {
            s.onActivity(a -> {
                idle();
                RecyclerView list = a.findViewById(R.id.events);
                layout(list);
                List<String> all = new ArrayList<>();
                for (TextView t : find(list, TextView.class)) all.add(t.getText().toString());
                // Activity words (contracts/fixtures/activity): "moved to", the old room on the second line.
                assertTrue(all.toString(), all.contains("Hall Sensor moved to Bedroom"));
                assertTrue(all.toString(), all.stream().anyMatch(t -> t.startsWith("It was in Kitchen")));
                assertEquals(all.toString(), 2, all.stream().filter("Hall Sensor moved to Bedroom"::equals).count());
            });
        }
    }
}
