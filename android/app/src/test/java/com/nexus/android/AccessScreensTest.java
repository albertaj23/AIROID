package com.nexus.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Looper;
import android.os.Parcel;
import android.view.Menu;
import android.view.View;
import android.view.WindowManager;
import android.widget.TextView;
import androidx.appcompat.app.AlertDialog;
import androidx.recyclerview.widget.RecyclerView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.google.android.material.appbar.MaterialToolbar;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.testing.TestApp;
import com.nexus.android.testing.TestData;
import com.nexus.android.ui.account.AccountActivity;
import com.nexus.android.ui.admin.UserGroupsActivity;
import com.nexus.android.ui.admin.UsersActivity;
import com.nexus.android.ui.detail.DeviceDetailActivity;
import com.nexus.android.ui.groups.GroupsActivity;
import com.nexus.android.ui.udp.RealDeviceActivity;
import com.nexus.core.Json;
import com.nexus.core.NexusApiException;
import com.nexus.core.dto.Access;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.GoogleAccountStatus;
import com.nexus.core.dto.ServerUdpInfo;
import com.nexus.core.dto.SetupStatus;
import com.nexus.core.dto.UdpDeviceCredentials;
import com.nexus.core.dto.UserGroup;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.shadows.ShadowDialog;

/** AND-008: member vs admin, user groups, real-device provisioning, Google link and add email. */
@RunWith(AndroidJUnit4.class)
public class AccessScreensTest {
    private static final String KEY = "K".repeat(43); // the shape of a device key, not one
    private static final String UDP_ID = "dev_01JF8Z3W5Q9V2K7M4N6P8R0007";
    private final Context ctx = ApplicationProvider.getApplicationContext();

    private static void idle() {
        shadowOf(Looper.getMainLooper()).idle();
    }

    private static AlertDialog dialog() {
        idle();
        AlertDialog d = (AlertDialog) ShadowDialog.getLatestDialog();
        assertNotNull("a dialog is showing", d);
        return d;
    }

    private static void choose(AlertDialog d, int index) {
        d.getListView().performItemClick(d.getListView().getChildAt(index), index, index);
        idle();
    }

    private static void press(AlertDialog d, int button) {
        d.getButton(button).performClick();
        idle();
    }

    private static void layout(RecyclerView list) {
        list.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(4000, View.MeasureSpec.EXACTLY));
        list.layout(0, 0, 1080, 4000);
    }

    private static Access access(boolean admin, String... groups) {
        Access a = new Access();
        a.admin = admin;
        a.deviceGroupIds = List.of(groups);
        return a;
    }

    private static FakeRepository admin() {
        return TestApp.install(FakeRepository.withDevices());
    }

    private static FakeRepository member() {
        FakeRepository repo = admin();
        repo.user.setValue(TestData.user("usr_01JF8Z3W5Q9V2K7M4N6P8R0002", "sam", "member"));
        repo.access.setValue(access(false, TestData.GROUP));
        return repo;
    }

    private static int visibility(android.app.Activity a, int id) {
        return a.findViewById(id).getVisibility();
    }

    private static Menu menu(android.app.Activity a) {
        return ((MaterialToolbar) a.findViewById(R.id.toolbar)).getMenu();
    }

    private static String textOf(android.app.Activity a, int id) {
        return ((TextView) a.findViewById(id)).getText().toString();
    }

    // ------------------------------------------------------------------ member vs admin

    @Test
    public void adminSeesManagementAndAMemberDoesNot() {
        admin();
        try (ActivityScenario<MainActivity> s = ActivityScenario.launch(MainActivity.class)) {
            idle();
            s.onActivity(a -> {
                assertEquals(View.VISIBLE, visibility(a, R.id.add_device));
                assertTrue(menu(a).findItem(R.id.action_real_device).isVisible());
                assertTrue(menu(a).findItem(R.id.action_user_groups).isVisible());
                assertTrue(menu(a).findItem(R.id.action_discovery).isVisible());
            });
        }
        member();
        try (ActivityScenario<MainActivity> s = ActivityScenario.launch(MainActivity.class)) {
            idle();
            s.onActivity(a -> {
                assertEquals(View.GONE, visibility(a, R.id.add_device));
                for (int id : new int[] {R.id.action_users, R.id.action_user_groups, R.id.action_real_device,
                        R.id.action_discovery}) {
                    assertFalse(menu(a).findItem(id).isVisible());
                }
                assertTrue(menu(a).findItem(R.id.action_groups).isVisible());
            });
        }
    }

    @Test
    public void losingAllAccessEmptiesTheListAndExplainsWhy() {
        FakeRepository repo = member();
        try (ActivityScenario<MainActivity> s = ActivityScenario.launch(MainActivity.class)) {
            idle();
            s.onActivity(a -> assertEquals(View.GONE, visibility(a, R.id.empty)));
            // What access.changed plus the resnapshot do in the real repository.
            repo.access.setValue(access(false));
            repo.store.applySnapshot(List.of(), repo.store.snapshotMarker());
            repo.store.replaceGroups(List.of());
            idle();
            s.onActivity(a -> {
                assertEquals(View.VISIBLE, visibility(a, R.id.empty));
                assertEquals(ctx.getString(R.string.access_none), textOf(a, R.id.empty));
            });
        }
    }

    @Test
    public void groupsForAMemberKeepControlsButNoManagementOrMoving() {
        member();
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            idle();
            s.onActivity(a -> {
                RecyclerView list = a.findViewById(R.id.groups);
                layout(list);
                assertEquals("no Ungrouped / New group zones", 1, list.getAdapter().getItemCount());
                View row = list.findViewHolderForAdapterPosition(0).itemView;
                assertEquals(View.GONE, row.findViewById(R.id.action_manage).getVisibility());
                assertEquals(View.VISIBLE, row.findViewById(R.id.action_on).getVisibility());
                com.google.android.material.chip.ChipGroup chips = row.findViewById(R.id.members);
                assertFalse(chips.getChildAt(0).isLongClickable());
                assertEquals(View.GONE, visibility(a, R.id.create_group));
            });
        }
        admin();
        try (ActivityScenario<GroupsActivity> s = ActivityScenario.launch(GroupsActivity.class)) {
            idle();
            s.onActivity(a -> {
                RecyclerView list = a.findViewById(R.id.groups);
                layout(list);
                assertEquals(3, list.getAdapter().getItemCount());
                View row = list.findViewHolderForAdapterPosition(0).itemView;
                assertEquals(View.VISIBLE, row.findViewById(R.id.action_manage).getVisibility());
                assertEquals(View.VISIBLE, visibility(a, R.id.create_group));
            });
        }
    }

    @Test
    public void deviceScreenHidesEditAndRemoveFromAMember() {
        member();
        Intent open = DeviceDetailActivity.intent(ctx, TestData.LIGHT);
        try (ActivityScenario<DeviceDetailActivity> s = ActivityScenario.launch(open)) {
            idle();
            s.onActivity(a -> {
                assertFalse(menu(a).findItem(R.id.action_edit).isVisible());
                assertFalse(menu(a).findItem(R.id.action_remove).isVisible());
                assertFalse(menu(a).findItem(R.id.action_sim_toggle).isVisible());
                assertTrue(menu(a).findItem(R.id.action_history).isVisible());
                assertEquals(View.GONE, visibility(a, R.id.udp_section));
            });
        }
    }

    // ------------------------------------------------------------------ user groups

    @Test
    public void userGroupsAreCreatedGivenMembersAndDeviceGroupsAndDeleted() {
        FakeRepository repo = admin();
        repo.users.add(TestData.user("usr_01JF8Z3W5Q9V2K7M4N6P8R0002", "sam", "member"));
        try (ActivityScenario<UserGroupsActivity> s = ActivityScenario.launch(UserGroupsActivity.class)) {
            idle();
            s.onActivity(a -> {
                assertEquals(View.VISIBLE, visibility(a, R.id.empty));
                a.findViewById(R.id.action).performClick();
            });
            AlertDialog create = dialog();
            ((TextView) create.findViewById(R.id.user_group_name)).setText("Family");
            press(create, AlertDialog.BUTTON_POSITIVE);
            assertTrue(repo.calls.contains("createUserGroup Family null"));

            s.onActivity(a -> open(a, 0));
            choose(dialog(), 0); // Members
            AlertDialog members = dialog();
            choose(members, 0);
            press(members, AlertDialog.BUTTON_POSITIVE);
            assertTrue(repo.calls.contains("userGroupMembers [usr_01JF8Z3W5Q9V2K7M4N6P8R0002]"));

            s.onActivity(a -> open(a, 0));
            choose(dialog(), 1); // Device access
            AlertDialog grants = dialog();
            choose(grants, 0);
            press(grants, AlertDialog.BUTTON_POSITIVE);
            assertTrue(repo.calls.contains("userGroupGrants [" + TestData.GROUP + "]"));
            UserGroup g = repo.userGroupList.get(0);
            s.onActivity(a -> {
                RecyclerView list = a.findViewById(R.id.list);
                layout(list);
                TextView subtitle = list.getChildAt(0).findViewById(R.id.subtitle);
                assertEquals("1 member · 1 device group", subtitle.getText().toString());
                open(a, 0);
            });

            choose(dialog(), 3); // Delete asks first
            assertFalse(repo.calls.contains("deleteUserGroup " + g.id));
            press(dialog(), AlertDialog.BUTTON_POSITIVE);
            assertTrue(repo.calls.contains("deleteUserGroup " + g.id));
        }
    }

    private static void open(android.app.Activity a, int position) {
        idle();
        RecyclerView list = a.findViewById(R.id.list);
        layout(list);
        list.getChildAt(position).performClick();
    }

    @Test
    public void aMemberOnUserGroupsSeesTheHubsRefusal() {
        FakeRepository repo = member();
        repo.accountError = new NexusApiException(403, "FORBIDDEN", "Admins only", null);
        try (ActivityScenario<UserGroupsActivity> s = ActivityScenario.launch(UserGroupsActivity.class)) {
            idle();
            s.onActivity(a -> {
                assertEquals("Admins only", textOf(a, R.id.error));
                assertEquals(View.GONE, visibility(a, R.id.action));
            });
        }
    }

    // ------------------------------------------------------------------ real devices

    private static Device udpDevice() {
        return Json.fromJson("{\"id\":\"" + UDP_ID + "\",\"name\":\"Porch\",\"type\":\"light\",\"status\":\"unknown\","
                + "\"connection\":\"udp\",\"capabilities\":[],\"adapterConfig\":{\"via\":\"direct\"},\"rev\":1}", Device.class);
    }

    private static FakeRepository udpHub() {
        FakeRepository repo = admin();
        repo.udp = Json.fromJson("{\"direct\":{\"host\":\"192.168.1.20\",\"port\":41234}}", ServerUdpInfo.class);
        repo.credentials = Json.fromJson("{\"key\":\"" + KEY + "\","
                + "\"connect\":{\"mode\":\"direct\",\"host\":\"192.168.1.20\",\"port\":41234}}", UdpDeviceCredentials.class);
        repo.credentials.device = udpDevice();
        return repo;
    }

    @Test
    public void provisioningOffersOnlyWhatTheHubHasAndShowsTheKeyOnce() {
        FakeRepository repo = udpHub();
        try (ActivityScenario<RealDeviceActivity> s = ActivityScenario.launch(RealDeviceActivity.class)) {
            idle();
            s.onActivity(a -> {
                assertTrue(a.findViewById(R.id.udp_via_direct).isEnabled());
                assertFalse(a.findViewById(R.id.udp_via_relay).isEnabled());
                ((TextView) a.findViewById(R.id.udp_name)).setText("Porch");
                a.findViewById(R.id.udp_create).performClick();
            });
            idle();
            assertTrue(repo.calls.contains("provision Porch light direct"));
            String line = "nxu1:" + UDP_ID + ":" + KEY + ":direct:192.168.1.20:41234";
            s.onActivity(a -> {
                assertEquals(View.GONE, visibility(a, R.id.udp_form));
                assertEquals(KEY, textOf(a, R.id.udp_cred_key));
                assertEquals(line, textOf(a, R.id.udp_cred_line));
                assertTrue((a.getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE) != 0);
                assertNotNull(((android.widget.ImageView) a.findViewById(R.id.udp_qr)).getDrawable());
                a.findViewById(R.id.udp_copy_line).performClick();
                assertEquals(line, ctx.getSystemService(ClipboardManager.class)
                        .getPrimaryClip().getItemAt(0).getText().toString());
            });
            // A screen rotation keeps it from memory; nothing saved or stored holds the key.
            s.recreate();
            idle();
            s.onActivity(a -> assertEquals(KEY, textOf(a, R.id.udp_cred_key)));
            assertNotPersisted(s);
        }
        assertEquals("provisioned once", 1, repo.calls.stream().filter(c -> c.startsWith("provision")).count());
        assertNotNull(repo.store.snapshot().device(UDP_ID));
    }

    private void assertNotPersisted(ActivityScenario<RealDeviceActivity> s) {
        s.onActivity(a -> {
            Bundle saved = new Bundle();
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().callActivityOnSaveInstanceState(a, saved);
            Parcel parcel = Parcel.obtain();
            parcel.writeBundle(saved);
            byte[] bytes = parcel.marshall();
            parcel.recycle();
            for (java.nio.charset.Charset c : new java.nio.charset.Charset[] {
                    java.nio.charset.StandardCharsets.UTF_8, java.nio.charset.StandardCharsets.UTF_16LE}) {
                assertFalse(new String(bytes, c).contains(KEY));
            }
        });
        java.io.File prefs = new java.io.File(ctx.getApplicationInfo().dataDir, "shared_prefs");
        java.io.File[] files = prefs.listFiles();
        if (files == null) return;
        for (java.io.File f : files) {
            try {
                assertFalse(java.nio.file.Files.readString(f.toPath()).contains(KEY));
            } catch (java.io.IOException e) {
                throw new AssertionError(e);
            }
        }
    }

    @Test
    public void aHubWithoutUdpCannotProvision() {
        FakeRepository repo = admin(); // udp == null
        try (ActivityScenario<RealDeviceActivity> s = ActivityScenario.launch(RealDeviceActivity.class)) {
            idle();
            s.onActivity(a -> {
                assertFalse(a.findViewById(R.id.udp_create).isEnabled());
                assertEquals(ctx.getString(R.string.udp_disabled), textOf(a, R.id.udp_via_hint));
            });
        }
        assertTrue(repo.calls.contains("udpInfo"));
    }

    @Test
    public void aUdpDeviceWaitsForItsFirstHelloAndItsKeyCanBeRotatedAndRevoked() {
        FakeRepository repo = udpHub();
        repo.store.applyDevice(udpDevice());
        try (ActivityScenario<DeviceDetailActivity> s =
                ActivityScenario.launch(DeviceDetailActivity.intent(ctx, UDP_ID))) {
            idle();
            s.onActivity(a -> {
                assertEquals(View.VISIBLE, visibility(a, R.id.udp_waiting));
                assertEquals(View.VISIBLE, visibility(a, R.id.udp_section));
                assertTrue(textOf(a, R.id.udp_details).contains("192.168.1.20"));
                a.findViewById(R.id.udp_revoke).performClick();
            });
            assertFalse(repo.calls.contains("revoke " + UDP_ID));
            press(dialog(), AlertDialog.BUTTON_POSITIVE);
            assertTrue(repo.calls.contains("revoke " + UDP_ID));

            s.onActivity(a -> a.findViewById(R.id.udp_rotate).performClick());
            press(dialog(), AlertDialog.BUTTON_POSITIVE);
            s.onActivity(a -> {
                Intent next = shadowOf(a).getNextStartedActivity();
                assertEquals(RealDeviceActivity.class.getName(), next.getComponent().getClassName());
                assertEquals(UDP_ID, next.getStringExtra("rotateDeviceId"));
            });
        }
        try (ActivityScenario<RealDeviceActivity> s = ActivityScenario.launch(RealDeviceActivity.rotate(ctx, UDP_ID))) {
            idle();
            s.onActivity(a -> assertEquals(KEY, textOf(a, R.id.udp_cred_key)));
            s.recreate();
            idle();
        }
        assertEquals("rotated once", 1, repo.calls.stream().filter(c -> c.startsWith("rotate")).count());
    }

    // ------------------------------------------------------------------ Google link, email

    @Test
    public void accountLinksAndUnlinksGoogle() {
        FakeRepository repo = admin();
        GoogleAccountStatus status = new GoogleAccountStatus();
        status.configured = true;
        status.linked = false;
        repo.google.setValue(status);
        SetupStatus setup = new SetupStatus();
        setup.google = Json.fromJson("{\"clientId\":\"web-client\"}", com.nexus.core.dto.GoogleConfig.class);
        repo.setupStatus = setup;
        AppContainer.from(ctx).google = (activity, clientId, nonce, callback) -> callback.onToken("id-" + clientId);
        try (ActivityScenario<AccountActivity> s = ActivityScenario.launch(AccountActivity.class)) {
            idle();
            s.onActivity(a -> {
                assertEquals(View.VISIBLE, visibility(a, R.id.google_link));
                a.findViewById(R.id.google_link).performClick();
            });
            // R-1: the password comes first; without one nothing is sent
            press(dialog(), AlertDialog.BUTTON_POSITIVE);
            assertTrue(repo.calls.stream().noneMatch(c -> c.startsWith("linkGoogle")));
            s.onActivity(a -> a.findViewById(R.id.google_link).performClick());
            AlertDialog password = dialog();
            ((TextView) password.findViewById(R.id.current)).setText("pw-now");
            press(password, AlertDialog.BUTTON_POSITIVE);
            assertTrue(repo.calls.contains("linkGoogle id-web-client pw-now"));
            s.onActivity(a -> {
                assertEquals(View.GONE, visibility(a, R.id.google_link));
                a.findViewById(R.id.google_unlink).performClick();
            });
            press(dialog(), AlertDialog.BUTTON_POSITIVE);
            assertTrue(repo.calls.contains("unlinkGoogle"));
        }
    }

    @Test
    public void anAccountWithoutEmailCanBeGivenOne() {
        FakeRepository repo = admin();
        repo.users.add(TestData.user("usr_01JF8Z3W5Q9V2K7M4N6P8R0002", "old", "member"));
        try (ActivityScenario<UsersActivity> s = ActivityScenario.launch(UsersActivity.class)) {
            idle();
            s.onActivity(a -> open(a, 0));
            choose(dialog(), 0); // Add email
            AlertDialog form = dialog();
            ((TextView) form.findViewById(R.id.text_input)).setText("old@example.com");
            press(form, AlertDialog.BUTTON_POSITIVE);
            assertTrue(repo.calls.contains("setEmail usr_01JF8Z3W5Q9V2K7M4N6P8R0002 old@example.com"));
        }
        assertNull(repo.accountError);
    }
}
