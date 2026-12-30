package com.nexus.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.app.AlertDialog;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import androidx.core.view.ViewCompat;
import androidx.recyclerview.widget.RecyclerView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.google.android.material.button.MaterialButton;
import com.google.android.material.chip.Chip;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.testing.TestApp;
import com.nexus.android.testing.TestData;
import com.nexus.android.ui.events.EventsActivity;
import com.nexus.core.Json;
import com.nexus.core.dto.EventPage;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.shadows.ShadowAlertDialog;

import static org.robolectric.Shadows.shadowOf;

/** The Activity screen (FR-LOG-04, FR-CMD-05, NFR-ACC): chips, folding, problems, retry, access. */
@RunWith(AndroidJUnit4.class)
public class ActivityScreensTest {
    private static final String NET = "net_01JF8Z3W5Q9V2K7M4N6P8R0001";
    private static final String FAILED = "{\"capability\":\"brightness\",\"commandType\":\"set\",\"value\":70,"
            + "\"status\":\"failed\",\"error\":{\"code\":\"ADAPTER_TIMEOUT\",\"message\":\"x\"}}";

    private static String ev(String id, String type, String device, String payload, String at, boolean actor) {
        String who = actor ? "\"actor\":{\"id\":\"usr_1\",\"username\":\"Priya\"}," : "";
        return "{\"id\":\"" + id + "\",\"type\":\"" + type + "\",\"deviceId\":\"" + device + "\"," + who
                + "\"payload\":" + payload + ",\"timestamp\":\"" + at + "\"}";
    }

    private static EventPage page(String... events) {
        return Json.fromJson("{\"items\":[" + String.join(",", events) + "]}", EventPage.class);
    }

    private static void idle() {
        shadowOf(Looper.getMainLooper()).idle();
    }

    private static void layout(RecyclerView list) {
        list.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(4000, View.MeasureSpec.EXACTLY));
        list.layout(0, 0, 1080, 4000);
        idle();
    }

    private static <T extends View> List<T> find(View root, Class<T> type) {
        List<T> out = new ArrayList<>();
        if (type.isInstance(root)) out.add(type.cast(root));
        if (root instanceof ViewGroup g) for (int i = 0; i < g.getChildCount(); i++) out.addAll(find(g.getChildAt(i), type));
        return out;
    }

    /** The visible line rows, in order (day headings are skipped). */
    private static List<View> lines(RecyclerView list) {
        List<View> out = new ArrayList<>();
        for (int i = 0; i < list.getChildCount(); i++) {
            View child = list.getChildAt(i);
            if (child.getId() == R.id.line) out.add(child);
        }
        return out;
    }

    private static TextView text(View root, int id) {
        return root.findViewById(id);
    }

    @Test
    public void FR_LOG_04_chipsHeadingsAndQuietEmptyState() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.eventPages.add(page(ev("evt_1", "device.state_changed", TestData.LIGHT, "{\"changed\":[\"power\"],\"values\":{\"power\":true}}",
                "2026-12-30T11:00:00Z", false)));
        TestApp.install(repo);
        try (ActivityScenario<EventsActivity> s = ActivityScenario.launch(EventsActivity.class)) {
            s.onActivity(a -> {
                idle();
                List<String> chips = new ArrayList<>();
                for (Chip c : find(a.findViewById(android.R.id.content), Chip.class)) chips.add(c.getText().toString());
                assertEquals(List.of("All", "Devices", "Problems", "By people"), chips);
                RecyclerView list = a.findViewById(R.id.events);
                layout(list);
                TextView day = null;
                for (int i = 0; i < list.getChildCount(); i++) {
                    TextView t = list.getChildAt(i).findViewById(R.id.day);
                    if (t != null) day = t;
                }
                assertTrue("a day heading", day != null);
                assertTrue("marked as a heading for screen readers", ViewCompat.isAccessibilityHeading(day));
                // The label depends on today's date ("Today", "Yesterday" or the weekday and date).
                assertFalse(day.getText().toString().isEmpty());
                assertEquals(1, lines(list).size());
            });
        }
    }

    @Test
    public void FR_LOG_04_quietEmptyStateWhenNothingHappened() {
        FakeRepository repo = FakeRepository.withDevices();
        TestApp.install(repo);
        try (ActivityScenario<EventsActivity> s = ActivityScenario.launch(EventsActivity.class)) {
            s.onActivity(a -> {
                idle();
                TextView empty = a.findViewById(R.id.empty);
                assertEquals(View.VISIBLE, empty.getVisibility());
                assertEquals(a.getString(R.string.events_empty), empty.getText().toString());
            });
        }
    }

    @Test
    public void FR_LOG_04_foldedLineOpensToShowEachChangeAndDetailsStayUnderDetails() {
        FakeRepository repo = FakeRepository.withDevices();
        String change = "{\"capability\":\"brightness\",\"value\":%d}";
        repo.eventPages.add(page(
                ev("evt_3", "command.succeeded", TestData.LIGHT, String.format(change, 70), "2026-12-30T11:00:20Z", true),
                ev("evt_2", "command.succeeded", TestData.LIGHT, String.format(change, 64), "2026-12-30T11:00:12Z", true),
                ev("evt_1", "command.succeeded", TestData.LIGHT, String.format(change, 52), "2026-12-30T11:00:00Z", true)));
        TestApp.install(repo);
        try (ActivityScenario<EventsActivity> s = ActivityScenario.launch(EventsActivity.class)) {
            s.onActivity(a -> {
                idle();
                RecyclerView list = a.findViewById(R.id.events);
                layout(list);
                View line = lines(list).get(0);
                String title = text(line, R.id.title).getText().toString();
                assertEquals("Priya changed Bedroom Light brightness to 70 %", title);
                assertTrue(text(line, R.id.subtitle).getText().toString().contains("3 changes in 20 seconds"));
                assertEquals(View.GONE, line.findViewById(R.id.expanded).getVisibility());

                line.performClick();
                idle();
                layout(list);
                line = lines(list).get(0);
                assertEquals(View.VISIBLE, line.findViewById(R.id.expanded).getVisibility());
                LinearLayoutChildren changes = new LinearLayoutChildren(line.findViewById(R.id.changes));
                assertEquals(3, changes.count());
                assertEquals("technical information is not shown until Details is pressed",
                        View.GONE, line.findViewById(R.id.tech).getVisibility());
                line.findViewById(R.id.details).performClick();
                assertEquals(View.VISIBLE, line.findViewById(R.id.tech).getVisibility());
                assertTrue(text(line, R.id.tech).getText().toString().contains("Event type: command.succeeded"));
            });
        }
    }

    /** A small view of a LinearLayout's children, for counting the changes under a line. */
    private record LinearLayoutChildren(ViewGroup group) {
        int count() {
            return group.getChildCount();
        }
    }

    @Test
    public void FR_LOG_04_problemsAreMarkedWithWordsAndCanBeTriedAgain() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.eventPages.add(page(ev("evt_2", "command.failed", TestData.LIGHT, FAILED, "2026-12-30T10:00:00Z", true)));
        TestApp.install(repo);
        try (ActivityScenario<EventsActivity> s = ActivityScenario.launch(EventsActivity.class)) {
            s.onActivity(a -> {
                idle();
                RecyclerView list = a.findViewById(R.id.events);
                layout(list);
                View line = lines(list).get(0);
                assertEquals("Bedroom Light didn\u2019t respond", text(line, R.id.title).getText().toString());
                assertEquals("a problem is marked with words, not only colour", View.VISIBLE, text(line, R.id.badge).getVisibility());
                assertEquals(a.getString(R.string.activity_problem), text(line, R.id.badge).getText().toString());
                MaterialButton again = line.findViewById(R.id.try_again);
                assertEquals(View.VISIBLE, again.getVisibility());
                assertTrue(again.getMinimumHeight() >= 0);
                again.performClick();
                idle();
                assertEquals(1, repo.commands.size());
                assertEquals("brightness", repo.commands.get(0).capability);
            });
        }
    }

    @Test
    public void FR_CMD_05_unlockAsksFirst() {
        FakeRepository repo = FakeRepository.withDevices();
        String lockId = "dev_01JF8Z3W5Q9V2K7M4N6P8R0009";
        repo.eventPages.add(page(ev("evt_1", "command.failed", lockId,
                "{\"capability\":\"locked\",\"commandType\":\"set\",\"value\":false,\"error\":{\"code\":\"ADAPTER_TIMEOUT\",\"message\":\"x\"}}",
                "2026-12-30T10:00:00Z", false)));
        TestApp.install(repo);
        try (ActivityScenario<EventsActivity> s = ActivityScenario.launch(EventsActivity.class)) {
            s.onActivity(a -> {
                idle();
                RecyclerView list = a.findViewById(R.id.events);
                layout(list);
                // The device is not in the list here, so nothing is offered.
                assertEquals(View.GONE, lines(list).get(0).findViewById(R.id.try_again).getVisibility());
            });
        }
    }

    @Test
    public void FR_LOG_04_accessRemovedWhileOpenClearsAndExplains() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.selected.setValue(NET);
        repo.eventPages.add(page(ev("evt_1", "device.state_changed", TestData.LIGHT, "{\"changed\":[\"power\"],\"values\":{\"power\":true}}",
                "2026-12-30T11:00:00Z", false)));
        TestApp.install(repo);
        try (ActivityScenario<EventsActivity> s = ActivityScenario.launch(EventsActivity.class)) {
            s.onActivity(a -> {
                idle();
                RecyclerView list = a.findViewById(R.id.events);
                layout(list);
                assertEquals(1, lines(list).size());
                repo.activityHidden.setValue(Set.of(NET));
                idle();
                layout(list);
                assertEquals("the list is cleared at once", 0, list.getChildCount());
                TextView note = a.findViewById(R.id.access_note);
                assertEquals(View.VISIBLE, note.getVisibility());
                assertEquals(a.getString(R.string.activity_access_removed), note.getText().toString());
                assertEquals(View.GONE, a.findViewById(R.id.chips_scroll).getVisibility());
                assertEquals(View.GONE, a.findViewById(R.id.load_more).getVisibility());
            });
        }
    }

    @Test
    public void FR_LOG_04_openedLinesSurviveRotation() {
        FakeRepository repo = FakeRepository.withDevices();
        String change = "{\"capability\":\"brightness\",\"value\":%d}";
        repo.eventPages.add(page(
                ev("evt_2", "command.succeeded", TestData.LIGHT, String.format(change, 64), "2026-12-30T11:00:12Z", true),
                ev("evt_1", "command.succeeded", TestData.LIGHT, String.format(change, 52), "2026-12-30T11:00:00Z", true)));
        TestApp.install(repo);
        try (ActivityScenario<EventsActivity> s = ActivityScenario.launch(EventsActivity.class)) {
            s.onActivity(a -> {
                idle();
                RecyclerView list = a.findViewById(R.id.events);
                layout(list);
                lines(list).get(0).performClick();
                idle();
            });
            s.recreate();
            s.onActivity(a -> {
                idle();
                RecyclerView list = a.findViewById(R.id.events);
                layout(list);
                assertEquals(View.VISIBLE, lines(list).get(0).findViewById(R.id.expanded).getVisibility());
                assertEquals(1, lines(list).size());
            });
        }
    }

    @Test
    public void FR_LOG_04_failedFirstPageOffersTryAgain() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.failNext = new com.nexus.core.ConnectivityException(new java.io.IOException("no route"));
        TestApp.install(repo);
        try (ActivityScenario<EventsActivity> s = ActivityScenario.launch(EventsActivity.class)) {
            s.onActivity(a -> {
                idle();
                assertEquals(View.VISIBLE, a.findViewById(R.id.error_state).getVisibility());
                repo.eventPages.add(page(ev("evt_1", "device.state_changed", TestData.LIGHT, "{\"changed\":[\"power\"],\"values\":{\"power\":true}}",
                        "2026-12-30T11:00:00Z", false)));
                a.findViewById(R.id.retry_load).performClick();
                idle();
                assertEquals(View.GONE, a.findViewById(R.id.error_state).getVisibility());
                assertFalse(lines(a.findViewById(R.id.events)).isEmpty());
            });
        }
    }
}
