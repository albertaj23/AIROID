package com.nexus.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Activity;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Looper;
import android.os.Parcel;
import android.view.Menu;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.TextView;
import androidx.appcompat.app.AlertDialog;
import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.google.android.material.appbar.MaterialToolbar;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.testing.TestApp;
import com.nexus.android.testing.TestData;
import com.nexus.android.ui.account.AccountActivity;
import com.nexus.android.ui.account.FirstRunSetupActivity;
import com.nexus.android.ui.account.SignupActivity;
import com.nexus.android.ui.admin.UserGroupsActivity;
import com.nexus.android.ui.detail.DeviceDetailActivity;
import com.nexus.android.ui.events.EventsActivity;
import com.nexus.android.ui.groups.GroupsActivity;
import com.nexus.android.ui.history.CommandHistoryActivity;
import com.nexus.android.ui.login.LoginActivity;
import com.nexus.android.ui.network.CreateNetworkActivity;
import com.nexus.android.ui.network.HubCodesActivity;
import com.nexus.android.ui.network.JoinActivity;
import com.nexus.android.ui.network.NetworkActivity;
import com.nexus.android.ui.network.WelcomeActivity;
import com.nexus.core.Json;
import com.nexus.core.NexusApiException;
import com.nexus.core.dto.Access;
import com.nexus.core.dto.CreateNetworkResponse;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.HubCode;
import com.nexus.core.dto.IssuedHubCode;
import com.nexus.core.dto.IssuedJoinCode;
import com.nexus.core.dto.JoinCode;
import com.nexus.core.dto.JoinPreview;
import com.nexus.core.dto.MyNetwork;
import com.nexus.core.dto.NetworkMember;
import com.nexus.core.dto.NetworkMembership;
import com.nexus.core.dto.SetupStatus;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.shadows.ShadowDialog;

/** AND-009: sign-up, welcome, join, create, network administration, hub codes and per-network roles. */
@RunWith(AndroidJUnit4.class)
public class NetworkScreensTest {
    private static final String HOME = "net_00000000000000000000000001";
    private static final String CABIN = "net_00000000000000000000000002";
    private static final String ME = "usr_01JF8Z3W5Q9V2K7M4N6P8R0001";
    private static final String CODE = "ABCDE-12345"; // the shape of a code, not one
    private static final String SECRET = "not-a-real-password";
    private final Context ctx = ApplicationProvider.getApplicationContext();

    private static void idle() {
        shadowOf(Looper.getMainLooper()).idle();
    }

    private static NetworkMembership membership(String id, String name, String role, String status) {
        NetworkMembership m = new NetworkMembership();
        m.id = id;
        m.name = name;
        m.role = role;
        m.status = status;
        return m;
    }

    private static Access access(NetworkMembership... networks) {
        Access a = new Access();
        a.deviceGroupIds = new ArrayList<>();
        a.networks = List.of(networks);
        for (NetworkMembership m : networks) if ("admin".equals(m.role) && "active".equals(m.status)) a.admin = true;
        return a;
    }

    /** A signed-in account with these memberships, the first one chosen. */
    private static FakeRepository repo(String role, NetworkMembership... networks) {
        FakeRepository r = TestApp.install(FakeRepository.withDevices());
        r.user.setValue(TestData.user(ME, "sam", role));
        r.access.setValue(access(networks));
        if (networks.length > 0) r.selected.setValue(networks[0].id);
        return r;
    }

    private static FakeRepository signedOut() {
        FakeRepository r = TestApp.install(FakeRepository.withDevices());
        r.loggedIn = false;
        r.user.setValue(null);
        return r;
    }

    /** The calls a test is about: every screen also reports foreground and starts realtime. */
    private static List<String> actions(FakeRepository repo) {
        List<String> out = new ArrayList<>(repo.calls);
        out.removeIf(c -> c.startsWith("foreground") || c.equals("startRealtime"));
        return out;
    }

    private static boolean secure(Activity a) {
        return (a.getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE) != 0;
    }

    private static boolean secureDialog() {
        idle();
        return (ShadowDialog.getLatestDialog().getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE) != 0;
    }

    private static int visibility(Activity a, int id) {
        return a.findViewById(id).getVisibility();
    }

    private static String textOf(Activity a, int id) {
        return ((TextView) a.findViewById(id)).getText().toString();
    }

    private static void type(Activity a, int id, String text) {
        ((TextView) a.findViewById(id)).setText(text);
    }

    private static void click(Activity a, int id) {
        a.findViewById(id).performClick();
        idle();
    }

    private static Menu menu(Activity a) {
        return ((MaterialToolbar) a.findViewById(R.id.toolbar)).getMenu();
    }

    private static boolean shows(Activity a, int item) {
        return menu(a).findItem(item).isVisible();
    }

    private static AlertDialog dialog() {
        idle();
        AlertDialog d = (AlertDialog) ShadowDialog.getLatestDialog();
        assertNotNull("a dialog is showing", d);
        return d;
    }

    private static String dialogMessage() {
        return ((TextView) dialog().findViewById(android.R.id.message)).getText().toString();
    }

    private static void press(int button) {
        dialog().getButton(button).performClick();
        idle();
    }

    private static void choose(int index) {
        AlertDialog d = dialog();
        d.getListView().performItemClick(d.getListView().getChildAt(index), index, index);
        idle();
    }

    private static Intent next(Activity a) {
        return shadowOf(a).getNextStartedActivity();
    }

    private static void assertOpens(Activity a, Class<?> target) {
        Intent i = next(a);
        assertNotNull("opens " + target.getSimpleName(), i);
        assertEquals(target.getName(), i.getComponent().getClassName());
    }

    private static NexusApiException error(int status, String code, String message, Map<String, Object> details) {
        return new NexusApiException(status, code, message, details);
    }

    /** Everything the activity would write to saved instance state. */
    private static String saved(ActivityScenario<? extends Activity> s) {
        Bundle state = new Bundle();
        s.onActivity(a -> {
            InstanceState.save(a, state);
        });
        Parcel p = Parcel.obtain();
        p.writeBundle(state);
        byte[] bytes = p.marshall();
        p.recycle();
        return new String(bytes, java.nio.charset.StandardCharsets.UTF_16LE)
                + new String(bytes, 1, bytes.length - 1, java.nio.charset.StandardCharsets.UTF_16LE)
                + new String(bytes, java.nio.charset.StandardCharsets.UTF_8);
    }

    private static final class InstanceState {
        static void save(Activity a, Bundle out) {
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().callActivityOnSaveInstanceState(a, out);
        }
    }

    // ------------------------------------------------------------------ sign-up

    private static SetupStatus status(Boolean signupOpen) {
        SetupStatus s = new SetupStatus();
        s.needsSetup = false;
        s.codeRequired = false;
        s.signupOpen = signupOpen;
        return s;
    }

    @Test
    public void signInOffersSignUpOnlyWhenTheHubSaysItIsOpen() {
        for (Boolean open : new Boolean[] {true, false, null /* a hub older than 2.3.0 */}) {
            signedOut().setupStatus = status(open);
            try (ActivityScenario<LoginActivity> s = ActivityScenario.launch(LoginActivity.class)) {
                idle();
                s.onActivity(a -> {
                    boolean yes = Boolean.TRUE.equals(open);
                    assertEquals("signupOpen " + open, yes ? View.VISIBLE : View.GONE, visibility(a, R.id.signup));
                    assertEquals(yes ? View.GONE : View.VISIBLE, visibility(a, R.id.invite_only));
                    assertTrue(secure(a));
                });
            }
        }
    }

    @Test
    public void signUpSaysThereIsNoEmailAndOpensTheDeviceList() {
        FakeRepository repo = signedOut();
        try (ActivityScenario<SignupActivity> s = ActivityScenario.launch(SignupActivity.class)) {
            s.onActivity(a -> {
                assertTrue(secure(a));
                assertTrue(textOf(a, R.id.no_email).contains("only the hub's owner can reset it"));
                assertNull(a.findViewById(R.id.email));
                type(a, R.id.username, "newbie");
                type(a, R.id.password, SECRET);
                type(a, R.id.confirm, SECRET + "x");
                click(a, R.id.submit);
                assertEquals(ctx.getString(R.string.account_passwords_differ), textOf(a, R.id.error));
                assertTrue("nothing sent", repo.signups.isEmpty());
                type(a, R.id.confirm, SECRET);
                click(a, R.id.submit);
                assertEquals(List.of(SECRET), repo.signups);
                assertOpens(a, MainActivity.class);
            });
        }
    }

    @Test
    public void everySignUpRefusalIsExplained() {
        FakeRepository repo = signedOut();
        Object[][] cases = {
            {error(403, "FORBIDDEN", "Sign-up is off on this hub", null), ctx.getString(R.string.signup_off)},
            {error(409, "CONFLICT", "x", Map.of("reason", "setup_required")), ctx.getString(R.string.signup_setup_required)},
            {error(409, "CONFLICT", "x", Map.of("reason", "username_taken")), ctx.getString(R.string.signup_username_taken)},
            {error(409, "CONFLICT", "x", Map.of("reason", "account_limit")), ctx.getString(R.string.signup_account_limit)},
            {error(429, "RATE_LIMITED", "Too many requests; retry in 3 s", null), "Too many requests; retry in 3 s"},
            {error(400, "VALIDATION_FAILED", "The password is too short", null), "The password is too short"},
        };
        try (ActivityScenario<SignupActivity> s = ActivityScenario.launch(SignupActivity.class)) {
            s.onActivity(a -> {
                for (Object[] c : cases) {
                    repo.signupError = (NexusApiException) c[0];
                    type(a, R.id.username, "newbie");
                    type(a, R.id.password, SECRET);
                    type(a, R.id.confirm, SECRET);
                    click(a, R.id.submit);
                    assertEquals(c[1], textOf(a, R.id.error));
                }
                assertNull(next(a));
            });
        }
    }

    @Test
    public void passwordsAreNeitherSavedNorKeptAcrossRecreation() {
        signedOut();
        try (ActivityScenario<SignupActivity> s = ActivityScenario.launch(SignupActivity.class)) {
            s.onActivity(a -> {
                type(a, R.id.password, SECRET);
                type(a, R.id.confirm, SECRET);
            });
            assertFalse(saved(s).contains(SECRET));
            s.recreate();
            s.onActivity(a -> {
                assertEquals("", textOf(a, R.id.password));
                assertEquals("", textOf(a, R.id.confirm));
            });
        }
    }

    @Test
    public void screensTakingPasswordsAreSecure() {
        signedOut();
        try (ActivityScenario<FirstRunSetupActivity> s = ActivityScenario.launch(FirstRunSetupActivity.class)) {
            s.onActivity(a -> assertTrue(secure(a)));
        }
        repo("member", membership(HOME, "Home", "member", "active"));
        try (ActivityScenario<AccountActivity> s = ActivityScenario.launch(AccountActivity.class)) {
            s.onActivity(a -> {
                assertTrue(secure(a));
                click(a, R.id.change_password);
                assertTrue("the dialog is its own window", secureDialog());
            });
        }
    }

    // ------------------------------------------------------------------ welcome and landing

    @Test
    public void anAccountInNoNetworkLandsOnJoinOrCreate() {
        repo("member");
        try (ActivityScenario<MainActivity> s = ActivityScenario.launch(MainActivity.class)) {
            idle();
            assertEquals(androidx.lifecycle.Lifecycle.State.DESTROYED, s.getState());
        }
        FakeRepository repo = repo("member");
        try (ActivityScenario<WelcomeActivity> s = ActivityScenario.launch(WelcomeActivity.class)) {
            s.onActivity(a -> {
                assertEquals(View.GONE, visibility(a, R.id.welcome_hub_codes));
                click(a, R.id.welcome_join);
                assertOpens(a, JoinActivity.class);
                click(a, R.id.welcome_create);
                assertOpens(a, CreateNetworkActivity.class);
                // Invited or added while waiting here: it moves on by itself.
                repo.access.setValue(access(membership(HOME, "Home", "member", "active")));
                idle();
                assertOpens(a, MainActivity.class);
            });
        }
    }

    @Test
    public void welcomeFromTheMenuStaysAndTheOwnerCanReachHubCodes() {
        repo("admin", membership(HOME, "Home", "admin", "active"));
        try (ActivityScenario<WelcomeActivity> s = ActivityScenario.launch(WelcomeActivity.class)) {
            s.onActivity(a -> {
                assertNull(next(a));
                assertEquals(View.VISIBLE, visibility(a, R.id.welcome_hub_codes));
            });
        }
    }

    // ------------------------------------------------------------------ join

    private static JoinPreview preview(boolean approve) {
        JoinPreview p = new JoinPreview();
        p.networkName = "Priya's <b>home</b>";
        p.admins = List.of("priya", "arun");
        p.approveJoins = approve;
        return p;
    }

    private static NetworkMembership joined(String status) {
        return membership(CABIN, "Cabin", "member", status);
    }

    @Test
    public void joiningPreviewsOncePerSubmitThenConfirms() {
        FakeRepository repo = repo("member");
        repo.preview = preview(true);
        repo.joinResult = joined("pending");
        try (ActivityScenario<JoinActivity> s = ActivityScenario.launch(JoinActivity.class)) {
            s.onActivity(a -> {
                assertTrue(secure(a));
                click(a, R.id.join_check);
                assertEquals(ctx.getString(R.string.join_missing), textOf(a, R.id.error));
                assertTrue("an empty field uses no try", actions(repo).isEmpty());
                type(a, R.id.join_code, "abcde12345");
                click(a, R.id.join_check);
                assertEquals("one preview", List.of("preview"), actions(repo));
                assertEquals(List.of("abcde12345"), repo.codes); // the hub normalises it
                assertEquals("names are plain text", "Priya's <b>home</b>", textOf(a, R.id.join_network));
                assertEquals(ctx.getString(R.string.join_admins, "priya, arun"), textOf(a, R.id.join_admins));
                assertEquals(ctx.getString(R.string.join_needs_approval), textOf(a, R.id.join_approval));
                assertEquals(View.GONE, visibility(a, R.id.join_check));
                click(a, R.id.join_confirm);
                assertEquals(List.of("preview", "join"), actions(repo));
                assertOpens(a, MainActivity.class);
            });
        }
    }

    @Test
    public void everyBadCodeShowsTheHubsOneMessageAndLimitsAreSaid() {
        FakeRepository repo = repo("member");
        try (ActivityScenario<JoinActivity> s = ActivityScenario.launch(JoinActivity.class)) {
            s.onActivity(a -> {
                for (String message : new String[] {"This code is not valid or has expired", "Too many requests; retry in 60 s"}) {
                    repo.networkError = error(message.startsWith("Too") ? 429 : 403,
                            message.startsWith("Too") ? "RATE_LIMITED" : "FORBIDDEN", message, null);
                    type(a, R.id.join_code, CODE);
                    click(a, R.id.join_check);
                    assertEquals(message, textOf(a, R.id.error));
                    assertEquals(View.GONE, visibility(a, R.id.join_preview));
                }
            });
        }
    }

    @Test
    public void editingTheCodeDropsThePreview() {
        FakeRepository repo = repo("member");
        repo.preview = preview(false);
        try (ActivityScenario<JoinActivity> s = ActivityScenario.launch(JoinActivity.class)) {
            s.onActivity(a -> {
                type(a, R.id.join_code, CODE);
                click(a, R.id.join_check);
                assertEquals(View.VISIBLE, visibility(a, R.id.join_preview));
                type(a, R.id.join_code, "ZZZZZ-ZZZZZ");
                idle();
                assertEquals(View.GONE, visibility(a, R.id.join_preview));
                click(a, R.id.join_confirm);
                assertEquals(List.of("preview"), actions(repo));
            });
        }
    }

    @Test
    public void rotationAndProcessDeathDropTheTypedCode() {
        FakeRepository repo = repo("member");
        repo.preview = preview(false);
        try (ActivityScenario<JoinActivity> s = ActivityScenario.launch(JoinActivity.class)) {
            s.onActivity(a -> {
                type(a, R.id.join_code, CODE);
                click(a, R.id.join_check);
            });
            assertFalse(saved(s).contains(CODE));
            s.recreate(); // rotation: the ViewModel survives, the code and its preview do not
            s.onActivity(a -> {
                assertEquals("", textOf(a, R.id.join_code));
                assertEquals(View.GONE, visibility(a, R.id.join_preview));
                assertEquals(View.VISIBLE, visibility(a, R.id.join_check));
            });
        }
        // Process death: a new ViewModel given the old saved state.
        Bundle state = new Bundle();
        try (org.robolectric.android.controller.ActivityController<JoinActivity> c =
                org.robolectric.Robolectric.buildActivity(JoinActivity.class)) {
            c.setup();
            type(c.get(), R.id.join_code, CODE);
            c.saveInstanceState(state);
        }
        try (org.robolectric.android.controller.ActivityController<JoinActivity> c =
                org.robolectric.Robolectric.buildActivity(JoinActivity.class)) {
            c.setup(state);
            assertEquals("", textOf(c.get(), R.id.join_code));
        }
    }

    // ------------------------------------------------------------------ create

    private static CreateNetworkResponse created() {
        return Json.fromJson("{\"network\":{\"id\":\"" + CABIN + "\",\"name\":\"Cabin\"},\"joinCode\":{\"code\":\"" + CODE
                + "\",\"expiresAt\":\"2027-01-04T10:15:30.123Z\",\"maxUses\":10,\"usesLeft\":10}}", CreateNetworkResponse.class);
    }

    @Test
    public void creatingShowsTheJoinCodeOnceAndCopiesItAsSensitive() {
        FakeRepository repo = repo("member");
        repo.created = created();
        try (ActivityScenario<CreateNetworkActivity> s = ActivityScenario.launch(CreateNetworkActivity.class)) {
            s.onActivity(a -> {
                assertTrue(secure(a));
                assertEquals(View.VISIBLE, visibility(a, R.id.hub_code_layout));
                type(a, R.id.network_name_input, "Cabin");
                click(a, R.id.create_submit);
                assertTrue("a member needs a hub code", actions(repo).isEmpty());
                type(a, R.id.hub_code, "HUBHB-22222");
                for (String message : new String[] {"This code is not valid or has expired",
                        "An account can administer at most 3 networks"}) {
                    repo.networkError = error(message.startsWith("This") ? 403 : 409, "X", message, null);
                    click(a, R.id.create_submit);
                    assertEquals(message, textOf(a, R.id.error));
                }
                click(a, R.id.create_submit);
                assertEquals(CODE, textOf(a, R.id.made_code_value));
                assertEquals(View.GONE, visibility(a, R.id.create_form));
                click(a, R.id.made_code_copy);
                ClipboardManager clips = a.getSystemService(ClipboardManager.class);
                assertEquals(CODE, clips.getPrimaryClip().getItemAt(0).getText().toString());
                assertTrue(clips.getPrimaryClipDescription().getExtras().getBoolean(ClipDescription.EXTRA_IS_SENSITIVE));
            });
            assertFalse(saved(s).contains(CODE));
            assertFalse(saved(s).contains("HUBHB-22222"));
            s.recreate();
            s.onActivity(a -> {
                assertEquals("still shown after rotation", CODE, textOf(a, R.id.made_code_value));
                click(a, R.id.create_continue);
                assertOpens(a, MainActivity.class);
            });
        }
    }

    @Test
    public void afterProcessDeathTheMadeCodeIsGoneAndTheFormDoesNotReturn() {
        repo("member").created = created();
        Bundle state = new Bundle();
        try (org.robolectric.android.controller.ActivityController<CreateNetworkActivity> c =
                org.robolectric.Robolectric.buildActivity(CreateNetworkActivity.class)) {
            c.setup();
            type(c.get(), R.id.network_name_input, "Cabin");
            type(c.get(), R.id.hub_code, "HUBHB-22222");
            click(c.get(), R.id.create_submit);
            c.saveInstanceState(state);
        }
        try (org.robolectric.android.controller.ActivityController<CreateNetworkActivity> c =
                org.robolectric.Robolectric.buildActivity(CreateNetworkActivity.class)) {
            c.create(state);
            assertTrue(c.get().isFinishing());
            assertOpens(c.get(), MainActivity.class);
        }
    }

    @Test
    public void theHubsOwnerNeedsNoCodeEvenWithoutANetwork() {
        FakeRepository repo = repo("admin");
        repo.created = created();
        try (ActivityScenario<CreateNetworkActivity> s = ActivityScenario.launch(CreateNetworkActivity.class)) {
            s.onActivity(a -> {
                assertEquals(View.GONE, visibility(a, R.id.hub_code_layout));
                type(a, R.id.network_name_input, "Cabin");
                click(a, R.id.create_submit);
                assertEquals(List.of("createNetwork Cabin"), actions(repo));
                assertEquals(List.of("null"), repo.codes);
            });
        }
    }

    // ------------------------------------------------------------------ per-network roles

    @Test
    public void theHubsOwnerWhoIsOnlyAMemberManagesAccountsButNoDevices() {
        repo("admin", membership(HOME, "Home", "member", "active"));
        try (ActivityScenario<MainActivity> s = ActivityScenario.launch(MainActivity.class)) {
            idle();
            s.onActivity(a -> {
                assertTrue(shows(a, R.id.action_users));
                assertTrue(shows(a, R.id.action_hub_codes));
                assertEquals(View.GONE, visibility(a, R.id.add_device));
                for (int id : new int[] {R.id.action_user_groups, R.id.action_discovery, R.id.action_real_device}) {
                    assertFalse(shows(a, id));
                }
                assertTrue("can leave", shows(a, R.id.action_network));
            });
        }
    }

    @Test
    public void aNetworksAdminManagesItsDevicesButNotTheHub() {
        repo("member", membership(HOME, "Home", "admin", "active"));
        try (ActivityScenario<MainActivity> s = ActivityScenario.launch(MainActivity.class)) {
            idle();
            s.onActivity(a -> {
                assertFalse(shows(a, R.id.action_users));
                assertFalse(shows(a, R.id.action_hub_codes));
                assertEquals(View.VISIBLE, visibility(a, R.id.add_device));
                for (int id : new int[] {R.id.action_user_groups, R.id.action_discovery, R.id.action_real_device}) {
                    assertTrue(shows(a, id));
                }
                assertEquals("one network, no switcher", View.GONE, visibility(a, R.id.network_switcher));
            });
        }
    }

    @Test
    public void switchingNetworksSwitchesWhatIsOffered() {
        FakeRepository repo = repo("member", membership(HOME, "Home", "admin", "active"),
                membership(CABIN, "Cabin", "member", "active"));
        try (ActivityScenario<MainActivity> s = ActivityScenario.launch(MainActivity.class)) {
            idle();
            s.onActivity(a -> {
                assertEquals(View.VISIBLE, visibility(a, R.id.network_switcher));
                assertEquals(ctx.getString(R.string.network_switcher, "Home"), textOf(a, R.id.network_switcher));
                assertEquals(View.VISIBLE, visibility(a, R.id.add_device));
                click(a, R.id.network_switcher);
                choose(1);
                assertEquals(List.of("select " + CABIN), actions(repo));
                assertEquals(ctx.getString(R.string.network_switcher, "Cabin"), textOf(a, R.id.network_switcher));
                assertEquals(View.GONE, visibility(a, R.id.add_device));
                assertFalse(shows(a, R.id.action_discovery));
            });
        }
    }

    @Test
    public void FR_AUTH_01_theWaysIntoActivityFollowTheNetworksSwitch() {
        FakeRepository repo = repo("member", membership(HOME, "Home", "member", "active"));
        Device light = TestData.light();
        light.networkId = HOME;
        light.rev = 3; // newer than the one the store holds, which it would keep otherwise
        repo.store.applySnapshot(List.of(light), repo.store.snapshotMarker());
        try (ActivityScenario<MainActivity> s = ActivityScenario.launch(MainActivity.class)) {
            idle();
            s.onActivity(a -> {
                assertTrue(shows(a, R.id.action_events));
                repo.activityHidden.setValue(Set.of(HOME));
                idle();
                assertFalse("gone at once", shows(a, R.id.action_events));
                repo.activityHidden.setValue(Set.of(CABIN));
                idle();
                assertTrue("another network's switch does not matter", shows(a, R.id.action_events));
            });
        }
        try (ActivityScenario<DeviceDetailActivity> s =
                ActivityScenario.launch(DeviceDetailActivity.intent(ctx, TestData.LIGHT))) {
            idle();
            s.onActivity(a -> {
                assertTrue(shows(a, R.id.action_history));
                repo.activityHidden.setValue(Set.of(HOME));
                idle();
                assertFalse(shows(a, R.id.action_history));
            });
        }
        repo.activityHidden.setValue(Set.of());
        try (ActivityScenario<CommandHistoryActivity> s =
                ActivityScenario.launch(CommandHistoryActivity.intent(ctx, TestData.LIGHT))) {
            idle();
            s.onActivity(a -> {
                assertFalse(a.isFinishing());
                repo.activityHidden.setValue(Set.of(HOME));
                idle();
                assertTrue("an open history closes", a.isFinishing());
            });
        }
    }

    @Test
    public void aPendingRequestWaitsAndEntersByItselfWhenApproved() {
        FakeRepository repo = repo("member", membership(CABIN, "Cabin", "member", "pending"));
        repo.pendingAdmins.put(CABIN, List.of("priya"));
        try (ActivityScenario<MainActivity> s = ActivityScenario.launch(MainActivity.class)) {
            idle();
            s.onActivity(a -> {
                assertEquals(View.VISIBLE, visibility(a, R.id.pending));
                assertEquals(ctx.getString(R.string.network_pending, "priya", "Cabin"), textOf(a, R.id.pending));
                assertEquals(View.GONE, visibility(a, R.id.swipe_refresh));
                assertEquals(View.GONE, visibility(a, R.id.add_device));
                for (int id : new int[] {R.id.action_groups, R.id.action_events, R.id.action_network}) {
                    assertFalse(shows(a, id));
                }
                assertTrue("can still join another", shows(a, R.id.action_add_network));
                repo.access.setValue(access(membership(CABIN, "Cabin", "member", "active")));
                idle();
                assertEquals(View.GONE, visibility(a, R.id.pending));
                assertEquals(View.VISIBLE, visibility(a, R.id.swipe_refresh));
                assertTrue(shows(a, R.id.action_groups));
            });
        }
    }

    @Test
    public void screensOfANetworkCloseWhenItIsNoLongerTheChosenOne() {
        for (Class<? extends Activity> screen : List.of(GroupsActivity.class, EventsActivity.class,
                UserGroupsActivity.class, NetworkActivity.class)) {
            FakeRepository repo = repo("member", membership(HOME, "Home", "admin", "active"),
                    membership(CABIN, "Cabin", "member", "active"));
            Intent open = new Intent(ctx, screen).putExtra("networkId", HOME);
            try (ActivityScenario<? extends Activity> s = ActivityScenario.launch(open)) {
                idle();
                // Removed from Home: the choice moves to what is left.
                repo.selected.setValue(CABIN);
                repo.access.setValue(access(membership(CABIN, "Cabin", "member", "active")));
                idle();
                s.onActivity(x -> assertTrue(screen.getSimpleName(), x.isFinishing()));
            }
        }
    }

    @Test
    public void adminScreensCloseWhenTheAdminRoleIsTakenAway() {
        FakeRepository repo = repo("member", membership(HOME, "Home", "admin", "active"));
        try (ActivityScenario<UserGroupsActivity> s = ActivityScenario.launch(UserGroupsActivity.class)) {
            idle();
            repo.access.setValue(access(membership(HOME, "Home", "member", "active")));
            idle();
            s.onActivity(x -> assertTrue(x.isFinishing()));
        }
    }

    @Test
    public void deviceControlsFollowTheDevicesOwnNetwork() {
        for (boolean admin : new boolean[] {true, false}) {
            FakeRepository repo = repo("member", membership(HOME, "Home", admin ? "admin" : "member", "active"),
                    membership(CABIN, "Cabin", "admin", "active"));
            com.nexus.core.dto.Device light = TestData.light();
            light.networkId = HOME;
            light.rev = 9;
            repo.store.applyDevice(light);
            try (ActivityScenario<DeviceDetailActivity> s =
                    ActivityScenario.launch(DeviceDetailActivity.intent(ctx, TestData.LIGHT))) {
                idle();
                s.onActivity(a -> {
                    assertEquals(admin, shows(a, R.id.action_edit));
                    assertEquals(admin, shows(a, R.id.action_remove));
                    assertEquals(admin, shows(a, R.id.action_sim_toggle));
                });
            }
        }
    }

    // ------------------------------------------------------------------ network administration

    private static MyNetwork network(String role) {
        MyNetwork n = new MyNetwork();
        n.id = HOME;
        n.name = "Home";
        n.approveJoins = false;
        n.role = role;
        n.status = "active";
        return n;
    }

    private static NetworkMember member(String id, String username, String role, String status) {
        NetworkMember m = new NetworkMember();
        m.userId = id;
        m.username = username;
        m.role = role;
        m.status = status;
        return m;
    }

    private FakeRepository administering() {
        FakeRepository repo = repo("member", membership(HOME, "Home", "admin", "active"));
        repo.networks.add(network("admin"));
        repo.members.add(member(ME, "sam", "admin", "active"));
        repo.members.add(member("usr_2", "kit", "member", "active"));
        repo.members.add(member("usr_3", "guest", "member", "pending"));
        return repo;
    }

    private Intent networkScreen() {
        return NetworkActivity.intent(ctx, HOME);
    }

    private static View row(Activity a, int list, int index) {
        return ((ViewGroup) a.findViewById(list)).getChildAt(index);
    }

    @Test
    public void anAdminApprovesTurnsDownRemovesAndChangesRoles() {
        FakeRepository repo = administering();
        try (ActivityScenario<NetworkActivity> s = ActivityScenario.launch(networkScreen())) {
            s.onActivity(a -> {
                idle();
                assertTrue(secure(a));
                assertEquals(View.VISIBLE, visibility(a, R.id.network_admin));
                assertEquals(2, ((ViewGroup) a.findViewById(R.id.member_list)).getChildCount());
                repo.calls.clear();
                row(a, R.id.pending_list, 0).performClick();
                choose(0);
                assertTrue(repo.calls.contains("approve usr_3"));
                row(a, R.id.pending_list, 0).performClick();
                choose(1);
                assertTrue("says the code goes too", dialogMessage().contains("cancels the current join code"));
                press(AlertDialog.BUTTON_POSITIVE);
                assertTrue(repo.calls.contains("remove usr_3"));
                row(a, R.id.member_list, 1).performClick();
                choose(0);
                assertTrue(repo.calls.contains("role usr_2 admin"));
                row(a, R.id.member_list, 1).performClick();
                choose(1);
                assertTrue(dialogMessage().contains("cancels the current join code"));
                press(AlertDialog.BUTTON_POSITIVE);
                assertTrue(repo.calls.contains("remove usr_2"));
            });
        }
    }

    @Test
    public void theLastAdminCannotLeaveOrBeDemotedAndSaysWhy() {
        FakeRepository repo = administering();
        String why = "A network needs an admin: name another one first";
        try (ActivityScenario<NetworkActivity> s = ActivityScenario.launch(networkScreen())) {
            s.onActivity(a -> {
                idle();
                repo.networkError = error(409, "CONFLICT", why, null);
                click(a, R.id.network_leave);
                press(AlertDialog.BUTTON_POSITIVE);
                assertEquals(why, org.robolectric.shadows.ShadowToast.getTextOfLatestToast());
                assertFalse(a.isFinishing());
                repo.networkError = error(409, "CONFLICT", why, null);
                row(a, R.id.member_list, 0).performClick();
                choose(0);
                assertEquals(why, org.robolectric.shadows.ShadowToast.getTextOfLatestToast());
            });
        }
    }

    @Test
    public void theJoinCodeIsMadeShownOnceCopiedAndRevoked() {
        FakeRepository repo = administering();
        repo.issuedJoinCode = Json.fromJson("{\"code\":\"" + CODE
                + "\",\"expiresAt\":\"2027-01-04T10:15:30.123Z\",\"maxUses\":10,\"usesLeft\":7}", IssuedJoinCode.class);
        try (ActivityScenario<NetworkActivity> s = ActivityScenario.launch(networkScreen())) {
            s.onActivity(a -> {
                idle();
                assertEquals(ctx.getString(R.string.network_code_none), textOf(a, R.id.code_status));
                assertEquals(View.GONE, visibility(a, R.id.code_revoke));
                click(a, R.id.code_make);
                assertEquals(CODE, textOf(a, R.id.made_code_value));
                assertTrue(textOf(a, R.id.code_status).contains("7 uses left"));
                click(a, R.id.made_code_copy);
                assertTrue(a.getSystemService(ClipboardManager.class).getPrimaryClipDescription().getExtras()
                        .getBoolean(ClipDescription.EXTRA_IS_SENSITIVE));
            });
            s.onActivity(a -> {
                click(a, R.id.code_revoke);
                press(AlertDialog.BUTTON_POSITIVE);
                assertTrue(repo.calls.contains("revokeJoinCode"));
                assertEquals("", textOf(a, R.id.made_code_value));
                assertEquals(View.GONE, visibility(a, R.id.made_code));
                assertEquals(ctx.getString(R.string.network_code_none), textOf(a, R.id.code_status));
                click(a, R.id.code_make);
                assertEquals(CODE, textOf(a, R.id.made_code_value));
            });
            assertFalse(saved(s).contains(CODE));
        }
    }

    @Test
    public void renameApprovalAndDeleteByTypedName() {
        FakeRepository repo = administering();
        try (ActivityScenario<NetworkActivity> s = ActivityScenario.launch(networkScreen())) {
            s.onActivity(a -> {
                idle();
                click(a, R.id.network_approval);
                assertTrue(repo.calls.contains("approval true"));
                click(a, R.id.network_rename);
                ((EditText) dialog().findViewById(R.id.text_input)).setText("Flat");
                press(AlertDialog.BUTTON_POSITIVE);
                assertTrue(repo.calls.contains("rename Flat"));
                repo.networkError = error(409, "CONFLICT", "Remove its devices first", null);
                click(a, R.id.network_delete);
                ((EditText) dialog().findViewById(R.id.text_input)).setText("Home");
                press(AlertDialog.BUTTON_POSITIVE);
                assertEquals("Remove its devices first", org.robolectric.shadows.ShadowToast.getTextOfLatestToast());
                assertFalse(a.isFinishing());
                click(a, R.id.network_delete);
                ((EditText) dialog().findViewById(R.id.text_input)).setText("Home");
                press(AlertDialog.BUTTON_POSITIVE);
                assertTrue(repo.calls.contains("deleteNetwork Home"));
                assertTrue(a.isFinishing());
            });
        }
    }

    @Test
    public void aMemberCanOnlyLeave() {
        FakeRepository repo = repo("member", membership(HOME, "Home", "member", "active"));
        repo.networks.add(network("member"));
        try (ActivityScenario<NetworkActivity> s = ActivityScenario.launch(networkScreen())) {
            s.onActivity(a -> {
                idle();
                assertEquals(View.GONE, visibility(a, R.id.network_admin));
                assertEquals(View.GONE, visibility(a, R.id.network_delete));
                assertFalse("no admin route is asked", repo.calls.stream().anyMatch(c -> c.startsWith("members")));
                click(a, R.id.network_leave);
                press(AlertDialog.BUTTON_POSITIVE);
                assertTrue(repo.calls.contains("leave " + HOME));
                assertTrue(a.isFinishing());
            });
        }
    }

    // ------------------------------------------------------------------ hub codes

    @Test
    public void theOwnerMakesListsAndRevokesHubCodes() {
        FakeRepository repo = repo("admin");
        HubCode code = Json.fromJson("{\"id\":\"acc_1\",\"createdAt\":\"2026-12-28T10:15:30.123Z\","
                + "\"expiresAt\":\"2026-12-29T10:15:30.123Z\"}", HubCode.class);
        repo.hubCodes.add(code);
        repo.issuedHubCode = Json.fromJson("{\"id\":\"acc_1\",\"code\":\"" + CODE
                + "\",\"expiresAt\":\"2026-12-29T10:15:30.123Z\"}", IssuedHubCode.class);
        try (ActivityScenario<HubCodesActivity> s = ActivityScenario.launch(HubCodesActivity.class)) {
            s.onActivity(a -> {
                idle();
                assertTrue(secure(a));
                click(a, R.id.action);
                assertEquals(CODE, textOf(a, R.id.made_code_value));
                androidx.recyclerview.widget.RecyclerView list = a.findViewById(R.id.list);
                list.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(2000, View.MeasureSpec.EXACTLY));
                list.layout(0, 0, 1080, 2000);
                list.getChildAt(0).performClick();
                press(AlertDialog.BUTTON_POSITIVE);
                assertTrue(repo.calls.contains("revokeHubCode acc_1"));
                assertEquals("the revoked code is no longer shown", View.GONE, visibility(a, R.id.made_code));
            });
        }
    }
}
