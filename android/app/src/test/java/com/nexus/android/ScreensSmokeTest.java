package com.nexus.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.content.Context;
import android.content.Intent;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.widget.RadioGroup;
import android.widget.TextView;
import androidx.recyclerview.widget.RecyclerView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.google.android.material.chip.Chip;
import com.google.android.material.chip.ChipGroup;
import com.google.android.material.materialswitch.MaterialSwitch;
import com.google.android.material.slider.Slider;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.testing.TestApp;
import com.nexus.android.testing.TestData;
import com.nexus.android.ui.add.AddDeviceActivity;
import com.nexus.android.ui.detail.DeviceDetailActivity;
import com.nexus.android.ui.events.EventsActivity;
import com.nexus.android.ui.groups.GroupsActivity;
import com.nexus.android.ui.login.LoginActivity;
import com.nexus.android.ui.setup.ServerSetupActivity;
import com.nexus.core.ConnectionState;
import com.nexus.core.ServerConfig;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Launches every screen against a fake repository (no network). */
@RunWith(AndroidJUnit4.class)
public class ScreensSmokeTest {
    private final Context ctx = ApplicationProvider.getApplicationContext();

    @Test
    public void SRS_8_2_firstLaunchRoutesToServerSetup() {
        TestApp.install(new FakeRepository());
        try (ActivityScenario<MainActivity> s = ActivityScenario.launch(MainActivity.class)) {
            Intent next = shadowOf((android.app.Application) ctx).getNextStartedActivity();
            assertEquals(ServerSetupActivity.class.getName(), next.getComponent().getClassName());
        }
    }

    @Test
    public void FR_AUTH_01_configuredButLoggedOutRoutesToLogin() {
        FakeRepository repo = new FakeRepository();
        repo.server = ServerConfig.of("192.168.1.20", 3000);
        TestApp.install(repo);
        try (ActivityScenario<MainActivity> s = ActivityScenario.launch(MainActivity.class)) {
            Intent next = shadowOf((android.app.Application) ctx).getNextStartedActivity();
            assertEquals(LoginActivity.class.getName(), next.getComponent().getClassName());
        }
    }

    @Test
    public void SRS_8_2_serverSetupScreenTestsConnection() {
        FakeRepository repo = TestApp.install(new FakeRepository());
        try (ActivityScenario<ServerSetupActivity> s = ActivityScenario.launch(ServerSetupActivity.class)) {
            s.onActivity(a -> {
                TextView port = a.findViewById(R.id.port);
                assertEquals("3000", port.getText().toString());
                ((TextView) a.findViewById(R.id.host)).setText("192.168.1.20");
                a.findViewById(R.id.test_connection).performClick();
                shadowOf(Looper.getMainLooper()).idle();
                assertTrue(repo.calls.contains("health 192.168.1.20:3000"));
                assertEquals(a.getString(R.string.setup_ok, "0.1.0"), ((TextView) a.findViewById(R.id.status)).getText().toString());
            });
        }
    }

    @Test
    public void FR_AUTH_01_loginScreenSignsIn() {
        FakeRepository repo = new FakeRepository();
        repo.server = ServerConfig.of("192.168.1.20", 3000);
        TestApp.install(repo);
        try (ActivityScenario<LoginActivity> s = ActivityScenario.launch(LoginActivity.class)) {
            s.onActivity(a -> {
                ((TextView) a.findViewById(R.id.username)).setText("admin");
                ((TextView) a.findViewById(R.id.password)).setText("pw-" + System.nanoTime());
                a.findViewById(R.id.login).performClick();
                shadowOf(Looper.getMainLooper()).idle();
                assertTrue(repo.loggedIn);
                Intent next = shadowOf(a).getNextStartedActivity();
                assertEquals(MainActivity.class.getName(), next.getComponent().getClassName());
            });
        }
    }

    @Test
    public void FR_UI_03_deviceListShowsSectionsAndBanner() {
        FakeRepository repo = TestApp.install(FakeRepository.withDevices());
        try (ActivityScenario<MainActivity> s = ActivityScenario.launch(MainActivity.class)) {
            s.onActivity(a -> {
                RecyclerView list = a.findViewById(R.id.devices);
                assertEquals(4, list.getAdapter().getItemCount());
                ChipGroup filter = a.findViewById(R.id.group_filter);
                assertEquals(2, filter.getChildCount()); // All + Bedroom
                TextView banner = a.findViewById(R.id.connection_banner);
                // ADR-0008: the sync indicator is always shown, Live included.
                assertEquals(View.VISIBLE, a.findViewById(R.id.sync_banner).getVisibility());
                repo.connection.setValue(ConnectionState.RECONNECTING);
                repo.sync.setValue(new com.nexus.core.SyncStatus(com.nexus.core.SyncStatus.Kind.RECONNECTING,
                        0, 2, 4_000, false, false, null, null));
                shadowOf(Looper.getMainLooper()).idle();
                assertEquals(View.VISIBLE, banner.getVisibility());
                assertEquals(a.getString(R.string.sync_reconnecting, 2, 4), banner.getText().toString());
                ((Chip) filter.getChildAt(1)).setChecked(true);
                awaitMain("filtered list", () -> list.getAdapter().getItemCount() == 2);
            });
        }
    }

    @Test
    public void FR_UI_07_expiredSessionReturnsToLogin() {
        FakeRepository repo = TestApp.install(FakeRepository.withDevices());
        try (ActivityScenario<MainActivity> s = ActivityScenario.launch(MainActivity.class)) {
            s.onActivity(a -> {
                repo.connection.setValue(ConnectionState.UNAUTHENTICATED);
                shadowOf(Looper.getMainLooper()).idle();
                assertTrue(repo.calls.contains("clearSession"));
                Intent next = shadowOf(a).getNextStartedActivity();
                assertEquals(LoginActivity.class.getName(), next.getComponent().getClassName());
            });
        }
    }

    @Test
    public void FR_UI_05_detailGeneratesControlsAndSendsCommands() {
        FakeRepository repo = TestApp.install(FakeRepository.withDevices());
        Intent intent = DeviceDetailActivity.intent(ctx, TestData.LIGHT);
        try (ActivityScenario<DeviceDetailActivity> s = ActivityScenario.launch(intent)) {
            s.onActivity(a -> {
                ViewGroup controls = a.findViewById(R.id.controls);
                assertEquals(5, controls.getChildCount());
                MaterialSwitch power = find(controls, MaterialSwitch.class).get(0);
                assertTrue(power.isChecked());
                Slider brightness = find(controls, Slider.class).get(0);
                assertEquals(40f, brightness.getValue(), 0f);
                assertEquals(0f, brightness.getValueFrom(), 0f);
                assertEquals(100f, brightness.getValueTo(), 0f);
                assertEquals(1f, brightness.getStepSize(), 0f);
                List<Chip> chips = find(controls, Chip.class);
                assertEquals(3, chips.size());
                assertTrue(chips.get(0).isChecked());
                assertTrue(texts(controls).contains("4.5 W")); // read-only power_w

                power.setChecked(false); // user toggles
                shadowOf(Looper.getMainLooper()).idle();
                assertEquals(1, repo.commands.size());
                assertEquals("power", repo.commands.get(0).capability);
                assertEquals(Boolean.FALSE, repo.commands.get(0).value);

                chips.get(2).performClick();
                shadowOf(Looper.getMainLooper()).idle();
                assertEquals("boost", repo.commands.get(1).value);

                // A live update rebinds values without echoing a command.
                com.nexus.core.dto.DeviceState st = TestData.light().state;
                st.version = 8;
                st.reported = new java.util.HashMap<>(st.reported);
                st.reported.put("power", false);
                st.reported.put("brightness", 75L);
                repo.store.applyState(st);
                shadowOf(Looper.getMainLooper()).idle();
                assertEquals(75f, brightness.getValue(), 0f);
                assertEquals(2, repo.commands.size());

                TextView error = a.findViewById(R.id.command_error);
                repo.commandResponse = TestData.command("cmd_01JF8Z3W5Q9V2K7M4N6P8R0007", "failed", "Device is offline");
                power.setChecked(true);
                shadowOf(Looper.getMainLooper()).idle();
                assertEquals(View.VISIBLE, error.getVisibility());
                assertEquals("Device is offline", error.getText().toString());
            });
        }
    }

    @Test
    public void FR_UI_04_pendingIndicatorFollowsDesired() {
        FakeRepository repo = TestApp.install(FakeRepository.withDevices());
        try (ActivityScenario<DeviceDetailActivity> s = ActivityScenario.launch(DeviceDetailActivity.intent(ctx, TestData.LIGHT))) {
            s.onActivity(a -> {
                ViewGroup controls = a.findViewById(R.id.controls);
                assertTrue(visibleTexts(controls).stream().noneMatch(t -> t.equals(a.getString(R.string.detail_pending))));
                com.nexus.core.dto.DeviceState st = TestData.light().state;
                st.version = 8;
                st.desired = java.util.Map.of("brightness", 90L);
                repo.store.applyState(st);
                shadowOf(Looper.getMainLooper()).idle();
                assertEquals(1, visibleTexts(controls).stream().filter(t -> t.equals(a.getString(R.string.detail_pending))).count());
            });
        }
    }

    @Test
    public void FR_SIM_02_addDeviceListsServerProfiles() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.profiles = List.of(TestData.lightProfile());
        TestApp.install(repo);
        try (ActivityScenario<AddDeviceActivity> s = ActivityScenario.launch(AddDeviceActivity.class)) {
            s.onActivity(a -> {
                RadioGroup profiles = a.findViewById(R.id.profiles);
                assertEquals(1, profiles.getChildCount());
                assertEquals("Simulated Light", ((TextView) a.findViewById(R.id.name)).getText().toString());
                a.findViewById(R.id.create).performClick();
                shadowOf(Looper.getMainLooper()).idle();
                assertTrue(repo.calls.contains("createDevice Simulated Light"));
            });
        }
    }

    @Test
    public void FR_DEV_07_groupsScreenLaunches() {
        TestApp.install(FakeRepository.withDevices());
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            s.onActivity(a -> {
                RecyclerView list = a.findViewById(R.id.groups);
                assertNotNull(list.getAdapter());
                assertEquals("one group, plus the Ungrouped and New group drop zones", 3, list.getAdapter().getItemCount());
            });
        }
    }

    @Test
    public void FR_LOG_04_eventsScreenLoadsMore() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.eventPages.add(TestData.events(0, 3, "evt_cursor_1"));
        repo.eventPages.add(TestData.events(3, 2, null));
        TestApp.install(repo);
        try (ActivityScenario<EventsActivity> s = ActivityScenario.launch(EventsActivity.class)) {
            s.onActivity(a -> {
                RecyclerView list = a.findViewById(R.id.events);
                View more = a.findViewById(R.id.load_more);
                // One day heading, then one row per event.
                assertEquals(4, list.getAdapter().getItemCount());
                assertEquals(View.VISIBLE, more.getVisibility());
                more.performClick();
                awaitMain("second page", () -> list.getAdapter().getItemCount() == 6);
                assertEquals(View.GONE, more.getVisibility());
            });
        }
    }

    /**
     * ListAdapter diffs on a background thread and posts the result to the main looper: idle the
     * looper until the specific condition holds, with a deadline.
     */
    private static void awaitMain(String what, java.util.function.BooleanSupplier condition) {
        long deadline = System.nanoTime() + 5_000_000_000L;
        while (true) {
            shadowOf(Looper.getMainLooper()).idle();
            if (condition.getAsBoolean()) return;
            if (System.nanoTime() > deadline) throw new AssertionError("timed out waiting for " + what);
            java.util.concurrent.locks.LockSupport.parkNanos(2_000_000);
        }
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

    private static List<String> texts(View root) {
        List<String> out = new ArrayList<>();
        for (TextView t : find(root, TextView.class)) out.add(t.getText().toString());
        return out;
    }

    private static List<String> visibleTexts(View root) {
        List<String> out = new ArrayList<>();
        for (TextView t : find(root, TextView.class)) if (t.getVisibility() == View.VISIBLE) out.add(t.getText().toString());
        return out;
    }
}
