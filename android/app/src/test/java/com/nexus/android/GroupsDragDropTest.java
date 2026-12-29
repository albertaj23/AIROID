package com.nexus.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.os.Looper;
import android.view.DragEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import android.widget.TextView;
import androidx.appcompat.app.AlertDialog;
import androidx.recyclerview.widget.RecyclerView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.google.android.material.chip.Chip;
import com.google.android.material.chip.ChipGroup;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.testing.TestApp;
import com.nexus.android.testing.TestData;
import com.nexus.android.ui.groups.DragPayload;
import com.nexus.android.ui.groups.DropListener;
import com.nexus.android.ui.groups.DropTarget;
import com.nexus.android.ui.groups.GroupsActivity;
import com.nexus.android.ui.groups.GroupsViewModel;
import com.nexus.android.ui.groups.MoveResult;
import com.nexus.core.NexusException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.shadows.ShadowDialog;

/** AND-006 (ADR-0012, design §19.5): drop handling, optimistic moves, Undo, rollback and accessibility actions. */
@RunWith(AndroidJUnit4.class)
public class GroupsDragDropTest {
    private static final String BEDROOM = TestData.GROUP;
    private static final String KITCHEN = TestData.KITCHEN;
    private static final String LIGHT = TestData.LIGHT;
    private static final String SENSOR = TestData.SENSOR;

    /** Rows, sorted by name: Bedroom (light), Kitchen (sensor), Ungrouped, New group. */
    private static FakeRepository twoGroups() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.store.applyGroupChange(KITCHEN, TestData.kitchen(), false);
        return TestApp.install(repo);
    }

    private static void idle() {
        shadowOf(Looper.getMainLooper()).idle();
    }

    private static View row(GroupsActivity a, int position) {
        idle();
        RecyclerView list = a.findViewById(R.id.groups);
        list.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(4000, View.MeasureSpec.EXACTLY));
        list.layout(0, 0, 1080, 4000);
        View v = list.getChildAt(position);
        assertNotNull("row " + position, v);
        return v;
    }

    private static List<Chip> chips(GroupsActivity a, int position) {
        ChipGroup group = row(a, position).findViewById(R.id.members);
        List<Chip> out = new ArrayList<>();
        for (int i = 0; i < group.getChildCount(); i++) out.add((Chip) group.getChildAt(i));
        return out;
    }

    private static List<String> names(GroupsActivity a, int position) {
        List<String> out = new ArrayList<>();
        for (Chip c : chips(a, position)) out.add(c.getText().toString());
        return out;
    }

    /** What the platform sends the section under the finger (a DragEvent cannot be constructed in a test). */
    private static void drop(GroupsActivity a, int position, String target, String device) {
        View section = row(a, position);
        DropListener listener = new DropListener(target, (ids, t) ->
                new androidx.lifecycle.ViewModelProvider(a).get(GroupsViewModel.class).move(ids, t));
        assertTrue(listener.handle(section, DragEvent.ACTION_DROP, new DragPayload(List.of(device))));
        idle();
    }

    private static String snackbar(GroupsActivity a) {
        idle();
        TextView text = a.findViewById(com.google.android.material.R.id.snackbar_text);
        return text == null ? null : text.getText().toString();
    }

    private static Button undoButton(GroupsActivity a) {
        idle();
        return a.findViewById(com.google.android.material.R.id.snackbar_action);
    }

    private static List<String> members(FakeRepository repo, String group) {
        return repo.store.snapshot().groups.get(group).deviceIds;
    }

    @Test
    public void FR_DEV_07_sectionsShowMemberChipsUngroupedAndNewGroup() {
        twoGroups();
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            s.onActivity(a -> {
                assertEquals(List.of("Bedroom Light"), names(a, 0));
                assertEquals(List.of("Hall Sensor"), names(a, 1));
                assertEquals("Ungrouped", ((TextView) row(a, 2).findViewById(R.id.title)).getText().toString());
                assertEquals("New group", ((TextView) row(a, 3).findViewById(R.id.title)).getText().toString());
            });
        }
    }

    @Test
    public void FR_DEV_07_dropTargetHighlightsOnlyWhileHoveredAndIgnoresForeignDrags() {
        twoGroups();
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            s.onActivity(a -> {
                View section = row(a, 1);
                List<String> drops = new ArrayList<>();
                DropListener l = new DropListener(KITCHEN, (ids, t) -> drops.add(t + " " + ids));
                DragPayload p = new DragPayload(List.of(LIGHT));
                assertFalse(l.handle(section, DragEvent.ACTION_DRAG_STARTED, "text from another app"));
                assertTrue(l.handle(section, DragEvent.ACTION_DRAG_STARTED, p));
                l.handle(section, DragEvent.ACTION_DRAG_ENTERED, p);
                assertTrue(section.isActivated());
                l.handle(section, DragEvent.ACTION_DRAG_EXITED, p);
                assertFalse(section.isActivated());
                l.handle(section, DragEvent.ACTION_DRAG_ENTERED, p);
                l.handle(section, DragEvent.ACTION_DROP, p);
                assertFalse(section.isActivated());
                assertEquals(List.of(KITCHEN + " [" + LIGHT + "]"), drops);
            });
        }
    }

    @Test
    public void FR_DEV_07_dropMovesWithoutConfirmationAndUndoMovesBack() {
        FakeRepository repo = twoGroups();
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            s.onActivity(a -> {
                ShadowDialog.reset();
                drop(a, 1, KITCHEN, LIGHT);
                assertEquals(null, ShadowDialog.getLatestDialog());
                assertTrue(repo.calls.contains("add " + KITCHEN + " [" + LIGHT + "]"));
                assertEquals(List.of("Bedroom Light", "Hall Sensor"), names(a, 1));
                assertEquals(List.of(), names(a, 0));
                assertEquals("Moved Bedroom Light to Kitchen", snackbar(a));

                undoButton(a).performClick();
                idle();
                assertTrue(repo.calls.contains("add " + BEDROOM + " [" + LIGHT + "]"));
                assertEquals(List.of("Bedroom Light"), names(a, 0));
                assertEquals(List.of(LIGHT), members(repo, BEDROOM));
            });
        }
    }

    @Test
    public void FR_DEV_07_dropOnUngroupedRemovesAndUndoAddsBack() {
        FakeRepository repo = twoGroups();
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            s.onActivity(a -> {
                drop(a, 2, DropTarget.UNGROUPED, SENSOR);
                assertTrue(repo.calls.contains("remove " + KITCHEN + " " + SENSOR));
                assertEquals(List.of("Hall Sensor"), names(a, 2));
                assertEquals("Removed Hall Sensor from Kitchen", snackbar(a));
                undoButton(a).performClick();
                idle();
                assertEquals(List.of(SENSOR), members(repo, KITCHEN));
            });
        }
    }

    @Test
    public void FR_DEV_07_undoOfAMoveFromUngroupedRemoves() {
        FakeRepository repo = twoGroups();
        repo.store.applyGroupChange(KITCHEN, emptyKitchen(), false);
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            s.onActivity(a -> {
                drop(a, 1, KITCHEN, SENSOR);
                undoButton(a).performClick();
                idle();
                assertTrue(repo.calls.contains("remove " + KITCHEN + " " + SENSOR));
                assertEquals(List.of(), members(repo, KITCHEN));
            });
        }
    }

    @Test
    public void FR_DEV_07_undoSurvivesARotationUntilItIsUsedOrExpires() {
        FakeRepository repo = twoGroups();
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            s.onActivity(a -> drop(a, 1, KITCHEN, LIGHT));
            s.recreate();
            s.onActivity(a -> {
                assertEquals("Moved Bedroom Light to Kitchen", snackbar(a));
                undoButton(a).performClick();
                idle();
                assertEquals(List.of(LIGHT), members(repo, BEDROOM));
            });
            s.recreate();
            s.onActivity(a -> assertFalse("a used Undo is not offered again",
                    "Moved Bedroom Light to Kitchen".equals(snackbar(a))));
            s.onActivity(a -> drop(a, 1, KITCHEN, LIGHT));
            shadowOf(Looper.getMainLooper()).idleFor(9, TimeUnit.SECONDS);
            s.recreate();
            s.onActivity(a -> assertEquals("expired", null, snackbar(a)));
        }
    }

    private static com.nexus.core.dto.Group emptyKitchen() {
        com.nexus.core.dto.Group g = TestData.kitchen();
        g.deviceIds = List.of();
        return g;
    }

    @Test
    public void FR_DEV_07_droppingOnTheCurrentGroupDoesNothing() {
        FakeRepository repo = twoGroups();
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            s.onActivity(a -> {
                drop(a, 0, BEDROOM, LIGHT);
                assertTrue(repo.calls.toString(), repo.calls.stream().noneMatch(c -> c.startsWith("add ") || c.startsWith("remove ")));
                assertEquals(null, snackbar(a));
            });
        }
    }

    @Test
    public void FR_DEV_07_failedMoveRollsBackAndSaysWhy() {
        FakeRepository repo = twoGroups();
        repo.failNext = new com.nexus.core.ConnectivityException(new java.io.IOException("no route"));
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            s.onActivity(a -> {
                drop(a, 1, KITCHEN, LIGHT);
                assertEquals(List.of("Bedroom Light"), names(a, 0));
                assertEquals(List.of("Hall Sensor"), names(a, 1));
                String message = snackbar(a);
                assertTrue(message, message.startsWith("Couldn't move Bedroom Light: "));
                View undo = undoButton(a);
                assertTrue(undo == null || undo.getVisibility() != View.VISIBLE);
            });
        }
    }

    @Test
    public void FR_DEV_07_moveShowsAtOnceWhileTheCallIsStillRunning() throws Exception {
        FakeRepository repo = twoGroups();
        repo.gate = new CountDownLatch(1);
        repo.failNext = new com.nexus.core.ConnectivityException(new java.io.IOException("no route"));
        ExecutorService io = Executors.newSingleThreadExecutor();
        try {
            GroupsViewModel vm = new GroupsViewModel(repo, io);
            vm.rows().observeForever(r -> { });
            idle();
            vm.move(List.of(LIGHT), KITCHEN);
            idle();
            assertEquals("optimistic", 2, vm.board().getValue().groups.get(1).members.size());
            assertEquals("the store is untouched", List.of(LIGHT), members(repo, BEDROOM));
            repo.gate.countDown();
            io.shutdown();
            assertTrue(io.awaitTermination(5, TimeUnit.SECONDS));
            idle();
            assertEquals("rolled back", 1, vm.board().getValue().groups.get(1).members.size());
            assertEquals(1, vm.board().getValue().groups.get(0).members.size());
            MoveResult result = vm.moveResults().getValue().take();
            assertEquals(MoveResult.Kind.FAILED, result.kind);
        } finally {
            io.shutdownNow();
        }
    }

    @Test
    public void FR_DEV_07_newGroupAsksForANameThenCreatesAndUndoMovesBack() {
        FakeRepository repo = twoGroups();
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            s.onActivity(a -> {
                Chip light = chips(a, 0).get(0);
                runAction(light, "Move to new group…");
                AlertDialog dialog = (AlertDialog) ShadowDialog.getLatestDialog();
                assertTrue("nothing is sent before the name", repo.calls.stream().noneMatch(c -> c.startsWith("createGroup")));
                ((TextView) dialog.findViewById(R.id.text_input)).setText("Study");
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertTrue(repo.calls.contains("createGroup Study [" + LIGHT + "]"));
                assertEquals("Moved Bedroom Light to Study", snackbar(a));
                assertEquals(List.of("Bedroom Light"), names(a, 2));
                undoButton(a).performClick();
                idle();
                assertEquals(List.of(LIGHT), members(repo, BEDROOM));
            });
        }
    }

    private static List<AccessibilityNodeInfo.AccessibilityAction> actions(View v) {
        AccessibilityNodeInfo info = AccessibilityNodeInfo.obtain();
        v.onInitializeAccessibilityNodeInfo(info);
        return info.getActionList();
    }

    private static List<String> labels(View v) {
        List<String> out = new ArrayList<>();
        for (AccessibilityNodeInfo.AccessibilityAction action : actions(v)) {
            if (action.getLabel() != null) out.add(action.getLabel().toString());
        }
        return out;
    }

    private static void runAction(View v, String label) {
        for (AccessibilityNodeInfo.AccessibilityAction action : actions(v)) {
            if (label.contentEquals(String.valueOf(action.getLabel()))) {
                assertTrue(v.performAccessibilityAction(action.getId(), null));
                idle();
                return;
            }
        }
        throw new AssertionError("no action " + label + " in " + labels(v));
    }

    @Test
    public void FR_UI_accessibilityActionsMoveAndRemove() {
        FakeRepository repo = twoGroups();
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            s.onActivity(a -> {
                List<String> labels = labels(chips(a, 0).get(0));
                assertTrue(labels.toString(), labels.containsAll(List.of("Move to Kitchen", "Remove from group", "Move to new group…")));
                assertFalse("not its own group", labels.contains("Move to Bedroom"));
                runAction(chips(a, 0).get(0), "Move to Kitchen");
                assertEquals(List.of(SENSOR, LIGHT), members(repo, KITCHEN));
                runAction(chips(a, 1).get(0), "Remove from group");
                assertEquals(List.of("Bedroom Light"), names(a, 2));
                List<String> ungrouped = labels(chips(a, 2).get(0));
                assertFalse(ungrouped.toString(), ungrouped.contains("Remove from group"));
                assertTrue(ungrouped.containsAll(List.of("Move to Bedroom", "Move to Kitchen")));
            });
        }
    }

    @Test
    public void FR_DEV_07_longPressStartsADrag() {
        twoGroups();
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            s.onActivity(a -> assertTrue(chips(a, 0).get(0).performLongClick()));
        }
    }
}
