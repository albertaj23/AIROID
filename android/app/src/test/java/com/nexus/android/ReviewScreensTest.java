package com.nexus.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import androidx.appcompat.app.AlertDialog;
import androidx.recyclerview.widget.RecyclerView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.google.android.material.materialswitch.MaterialSwitch;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.testing.TestApp;
import com.nexus.android.testing.TestData;
import com.nexus.android.ui.detail.DeviceDetailActivity;
import com.nexus.android.ui.discovery.DiscoveryActivity;
import com.nexus.android.ui.history.CommandHistoryActivity;
import com.nexus.android.ui.setup.ServerSetupActivity;
import com.nexus.core.Json;
import com.nexus.core.ServerConfig;
import com.nexus.core.dto.CommandPage;
import com.nexus.core.dto.DeviceListResponse;
import com.nexus.core.dto.DiscoveryCandidate;
import com.nexus.core.ws.Payloads;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.shadows.ShadowDialog;

/** AND-003 screens: forward-compatible controls, pairing link, discovery, history, server status. */
@RunWith(AndroidJUnit4.class)
public class ReviewScreensTest {
    private static final String DOOR = "dev_01JF8Z3W5Q9V2K7M4N6P8R0003";
    private final Context ctx = ApplicationProvider.getApplicationContext();

    private static String fixture(String path) throws IOException {
        try (InputStream in = ReviewScreensTest.class.getClassLoader().getResourceAsStream(path)) {
            assertNotNull("fixture " + path, in);
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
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

    /** Repository calls that change or probe the hub (lifecycle calls from ForegroundTracker excluded). */
    private static List<String> hubCalls(FakeRepository repo) {
        List<String> out = new ArrayList<>();
        for (String c : repo.calls) if (c.startsWith("saveServer") || c.startsWith("health")) out.add(c);
        return out;
    }

    private static void idle() {
        shadowOf(Looper.getMainLooper()).idle();
    }

    @Test
    public void FR_UI_04_forwardFixtureDeviceShowsUnsupportedControlAndPowerStillWorks() throws Exception {
        FakeRepository repo = FakeRepository.withDevices();
        // Parsed by the production Gson configuration, i.e. the same parser ApiClient uses.
        DeviceListResponse r = Json.fromJson(fixture("forward/DeviceListResponse.unknown_capability.json"), DeviceListResponse.class);
        repo.store.applySnapshot(r.items, repo.store.snapshotMarker());
        TestApp.install(repo);
        try (ActivityScenario<DeviceDetailActivity> s = ActivityScenario.launch(DeviceDetailActivity.intent(ctx, DOOR))) {
            s.onActivity(a -> {
                ViewGroup controls = a.findViewById(R.id.controls);
                assertEquals(2, controls.getChildCount());
                assertTrue(texts(controls).contains(a.getString(R.string.detail_unsupported_type, "action")));
                assertTrue(texts(controls).contains("Open / close"));
                MaterialSwitch power = find(controls, MaterialSwitch.class).get(0);
                assertTrue(power.isChecked());
                power.setChecked(false);
                idle();
                assertEquals(1, repo.commands.size());
                assertEquals("power", repo.commands.get(0).capability);
                assertEquals(Boolean.FALSE, repo.commands.get(0).value);
            });
        }
    }

    @Test
    public void FR_UI_03_forwardFixtureDeviceIsListed() throws Exception {
        FakeRepository repo = FakeRepository.withDevices();
        DeviceListResponse r = Json.fromJson(fixture("forward/DeviceListResponse.unknown_capability.json"), DeviceListResponse.class);
        repo.store.applySnapshot(r.items, repo.store.snapshotMarker());
        TestApp.install(repo);
        try (ActivityScenario<MainActivity> s = ActivityScenario.launch(MainActivity.class)) {
            s.onActivity(a -> {
                RecyclerView list = a.findViewById(R.id.devices);
                list.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(4000, View.MeasureSpec.EXACTLY));
                list.layout(0, 0, 1080, 4000);
                assertTrue(texts(list).contains("Garage Door"));
            });
        }
    }

    @Test
    public void NFR_SEC_01_pairingLinkToAnotherHubShowsTheSwitchDialogBeforeAnyChange() {
        FakeRepository repo = TestApp.install(FakeRepository.withDevices());
        Intent link = new Intent(Intent.ACTION_VIEW, Uri.parse("nexus://connect?url=http%3A%2F%2F192.168.1.99%3A3000&token=abc"))
                .setClass(ctx, ServerSetupActivity.class);
        try (ActivityScenario<ServerSetupActivity> s = ActivityScenario.launch(link)) {
            s.onActivity(a -> {
                idle();
                AlertDialog dialog = (AlertDialog) ShadowDialog.getLatestDialog();
                assertNotNull(dialog);
                assertTrue(dialog.isShowing());
                TextView message = dialog.findViewById(android.R.id.message);
                assertEquals("Switch hub from 192.168.1.20:3000 to 192.168.1.99:3000? You'll need to sign in again.",
                        message.getText().toString());
                TextView host = a.findViewById(R.id.host);
                assertEquals("form untouched before confirming", "192.168.1.20", host.getText().toString());
                assertTrue(hubCalls(repo).isEmpty());

                dialog.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertEquals("192.168.1.99", host.getText().toString());
                assertEquals("3000", ((TextView) a.findViewById(R.id.port)).getText().toString());
                assertTrue("still not saved", hubCalls(repo).isEmpty());
                assertEquals(ServerConfig.of("192.168.1.20", 3000), repo.server);

                a.findViewById(R.id.save).performClick();
                idle();
                assertEquals(List.of("saveServer 192.168.1.99:3000"), hubCalls(repo));
            });
        }
    }

    @Test
    public void SRS_8_2_pairingLinkOnFirstLaunchPrefillsSetup() {
        FakeRepository repo = TestApp.install(new FakeRepository());
        Intent link = new Intent(Intent.ACTION_VIEW, Uri.parse("nexus://connect?url=https%3A%2F%2Fhub.local%3A8443"))
                .setClass(ctx, ServerSetupActivity.class);
        try (ActivityScenario<ServerSetupActivity> s = ActivityScenario.launch(link)) {
            s.onActivity(a -> {
                idle();
                assertEquals("https://hub.local", ((TextView) a.findViewById(R.id.host)).getText().toString());
                assertEquals("8443", ((TextView) a.findViewById(R.id.port)).getText().toString());
                assertTrue(hubCalls(repo).isEmpty());
            });
        }
    }

    @Test
    public void FR_DISC_05_discoveryScreenScansAndApproves() {
        FakeRepository repo = FakeRepository.withDevices();
        DiscoveryCandidate c = Json.fromJson("{\"id\":\"cand_01JF8Z3W5Q9V2K7M4N6P8R0001\",\"source\":\"simulator\",\"name\":\"Hall plug\","
                + "\"type\":\"plug\",\"connection\":\"simulator\",\"capabilities\":[],\"adapterConfig\":{},"
                + "\"discoveredAt\":\"2026-12-23T10:15:01.123Z\",\"status\":\"pending\"}", DiscoveryCandidate.class);
        repo.candidates.add(c);
        TestApp.install(repo);
        try (ActivityScenario<DiscoveryActivity> s = ActivityScenario.launch(DiscoveryActivity.class)) {
            s.onActivity(a -> {
                RecyclerView list = a.findViewById(R.id.candidates);
                assertEquals(1, list.getAdapter().getItemCount());
                a.findViewById(R.id.scan).performClick();
                idle();
                assertTrue(repo.calls.contains("scan"));
                list.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(2000, View.MeasureSpec.EXACTLY));
                list.layout(0, 0, 1080, 2000);
                list.getChildAt(0).performClick();
                idle();
                AlertDialog dialog = (AlertDialog) ShadowDialog.getLatestDialog();
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertTrue(repo.calls.contains("approve cand_01JF8Z3W5Q9V2K7M4N6P8R0001 null"));
                assertEquals(0, list.getAdapter().getItemCount());
            });
        }
    }

    @Test
    public void FR_CMD_05_historyScreenListsCommandsWithOutcome() {
        FakeRepository repo = FakeRepository.withDevices();
        CommandPage page = new CommandPage();
        page.items = List.of(TestData.command("cmd_01JF8Z3W5Q9V2K7M4N6P8R0002", "failed", "Device is offline"),
                TestData.command("cmd_01JF8Z3W5Q9V2K7M4N6P8R0001", "succeeded", null));
        repo.historyPages.add(page);
        TestApp.install(repo);
        try (ActivityScenario<CommandHistoryActivity> s = ActivityScenario.launch(CommandHistoryActivity.intent(ctx, TestData.LIGHT))) {
            s.onActivity(a -> {
                RecyclerView list = a.findViewById(R.id.history);
                list.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(2000, View.MeasureSpec.EXACTLY));
                list.layout(0, 0, 1080, 2000);
                assertEquals(2, list.getAdapter().getItemCount());
                assertTrue(texts(list).stream().anyMatch(t -> t.contains("Device is offline")));
                assertEquals(View.GONE, a.findViewById(R.id.load_more).getVisibility());
            });
        }
    }

    @Test
    public void FR_UI_07_shuttingDownHubShowsInTheBanner() {
        FakeRepository repo = TestApp.install(FakeRepository.withDevices());
        try (ActivityScenario<MainActivity> s = ActivityScenario.launch(MainActivity.class)) {
            s.onActivity(a -> {
                TextView banner = a.findViewById(R.id.connection_banner);
                repo.sync.setValue(new com.nexus.core.SyncStatus(com.nexus.core.SyncStatus.Kind.LIVE,
                        0, 0, -1, false, false, null, null));
                idle();
                assertEquals(a.getString(R.string.sync_live_never), banner.getText().toString());
                Payloads.Status down = new Payloads.Status();
                down.status = "shutting_down";
                repo.serverStatus.setValue(down);
                idle();
                assertEquals(View.VISIBLE, banner.getVisibility());
                assertEquals(a.getString(R.string.banner_shutting_down), banner.getText().toString());
            });
        }
    }
}
