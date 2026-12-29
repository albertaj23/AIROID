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
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import androidx.appcompat.app.AlertDialog;
import androidx.recyclerview.widget.RecyclerView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.google.android.material.textfield.TextInputLayout;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.testing.TestApp;
import com.nexus.android.testing.TestData;
import com.nexus.android.ui.account.AccountActivity;
import com.nexus.android.ui.account.FirstRunSetupActivity;
import com.nexus.android.ui.admin.UsersActivity;
import com.nexus.android.ui.login.LoginActivity;
import com.nexus.core.ConnectionState;
import com.nexus.core.NexusApiException;
import com.nexus.core.dto.SetupStatus;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.shadows.ShadowDialog;
import org.robolectric.shadows.ShadowToast;

/** AND-004/AND-007 screens: first-run setup, account, admin users and invitations. */
@RunWith(AndroidJUnit4.class)
public class AccountsScreensTest {
    private static final String ADMIN_ID = "usr_01JF8Z3W5Q9V2K7M4N6P8R0001";
    private static final String MEMBER_ID = "usr_01JF8Z3W5Q9V2K7M4N6P8R0002";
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

    private static List<String> texts(View root) {
        List<String> out = new ArrayList<>();
        for (TextView t : find(root, TextView.class)) {
            if (t.getVisibility() == View.VISIBLE) out.add(t.getText().toString()); // hidden badges and subtitles
        }
        return out;
    }

    private static void layout(RecyclerView list) {
        list.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(3000, View.MeasureSpec.EXACTLY));
        list.layout(0, 0, 1080, 3000);
    }

    private static void type(android.app.Activity a, int id, String value) {
        ((TextView) a.findViewById(id)).setText(value);
    }

    private static AlertDialog dialog() {
        idle();
        AlertDialog d = (AlertDialog) ShadowDialog.getLatestDialog();
        assertNotNull("a dialog is showing", d);
        return d;
    }

    private static FakeRepository admin() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.user.setValue(TestData.user(ADMIN_ID, "owner", "admin"));
        repo.users.add(TestData.user(ADMIN_ID, "owner", "admin"));
        repo.users.add(TestData.user(MEMBER_ID, "sam", "member"));
        return repo;
    }

    private static FakeRepository signedOutHub(boolean needsSetup) {
        FakeRepository repo = new FakeRepository();
        repo.server = com.nexus.core.ServerConfig.of("192.168.1.20", 3000);
        SetupStatus s = new SetupStatus();
        s.needsSetup = needsSetup;
        s.codeRequired = needsSetup;
        repo.setupStatus = s;
        return repo;
    }

    // ------------------------------------------------------------------ first-run setup

    @Test
    public void FR_AUTH_01_signInOnAHubWithNoAccountOpensFirstRunSetup() {
        FakeRepository repo = TestApp.install(signedOutHub(true));
        try (ActivityScenario<LoginActivity> s = ActivityScenario.launch(LoginActivity.class)) {
            s.onActivity(a -> {
                idle();
                assertTrue(repo.calls.contains("setupStatus"));
                Intent next = shadowOf(a).getNextStartedActivity();
                assertNotNull(next);
                assertEquals(FirstRunSetupActivity.class.getName(), next.getComponent().getClassName());
            });
        }
    }

    @Test
    public void FR_AUTH_01_signInOnASetUpHubOrAnOlderHubStaysOnSignIn() {
        FakeRepository repo = TestApp.install(signedOutHub(false));
        try (ActivityScenario<LoginActivity> s = ActivityScenario.launch(LoginActivity.class)) {
            s.onActivity(a -> {
                idle();
                assertNull(shadowOf(a).getNextStartedActivity());
            });
        }
        repo.setupStatusError = new NexusApiException(404, "NOT_FOUND", "no route", null);
        try (ActivityScenario<LoginActivity> s = ActivityScenario.launch(LoginActivity.class)) {
            s.onActivity(a -> {
                idle();
                assertNull("a hub without /auth/setup keeps sign-in", shadowOf(a).getNextStartedActivity());
                assertEquals(View.GONE, a.findViewById(R.id.error).getVisibility());
            });
        }
    }

    @Test
    public void FR_AUTH_01_firstRunSetupAsksForTheTerminalCodeAndSendsItAsTyped() {
        FakeRepository repo = TestApp.install(signedOutHub(true));
        try (ActivityScenario<FirstRunSetupActivity> s = ActivityScenario.launch(FirstRunSetupActivity.class)) {
            s.onActivity(a -> {
                idle();
                assertEquals(a.getString(R.string.first_run_title), a.getSupportActionBar().getTitle().toString());
                TextInputLayout code = a.findViewById(R.id.code_layout);
                assertEquals(View.VISIBLE, code.getVisibility());
                assertTrue(code.getHelperText().toString().contains("terminal on the Mac"));
                assertFalse("the code is never saved in instance state", a.findViewById(R.id.code).isSaveEnabled());

                type(a, R.id.code, "abcde12345");
                type(a, R.id.username, "owner");
                type(a, R.id.password, "correct horse battery");
                type(a, R.id.confirm, "correct horse battery");
                a.findViewById(R.id.submit).performClick();
                idle();
                assertTrue(repo.calls.contains("completeSetup owner"));
                assertEquals(List.of("abcde12345"), repo.codes);
                assertTrue(repo.calls.contains("startRealtime"));
                Intent next = shadowOf(a).getNextStartedActivity();
                assertEquals(MainActivity.class.getName(), next.getComponent().getClassName());
            });
        }
    }

    @Test
    public void FR_AUTH_01_firstRunSetupChecksOnlyTypingAndShowsTheHubsErrors() {
        FakeRepository repo = TestApp.install(signedOutHub(true));
        try (ActivityScenario<FirstRunSetupActivity> s = ActivityScenario.launch(FirstRunSetupActivity.class)) {
            s.onActivity(a -> {
                idle();
                TextView error = a.findViewById(R.id.error);
                type(a, R.id.username, "owner");
                type(a, R.id.password, "short");
                type(a, R.id.confirm, "shorT");
                a.findViewById(R.id.submit).performClick();
                idle();
                assertEquals(a.getString(R.string.account_passwords_differ), error.getText().toString());
                type(a, R.id.confirm, "short");
                a.findViewById(R.id.submit).performClick();
                idle();
                assertEquals(a.getString(R.string.account_code_missing), error.getText().toString());
                assertFalse(repo.calls.stream().anyMatch(c -> c.startsWith("completeSetup")));

                // A short password is the hub's call: it is sent, and its message shown.
                type(a, R.id.code, "WRONG-00000");
                repo.accountError = new NexusApiException(403, "FORBIDDEN",
                        "Setup code is missing or wrong (it is printed in the hub’s terminal)", null);
                a.findViewById(R.id.submit).performClick();
                idle();
                assertEquals("Setup code is missing or wrong (it is printed in the hub’s terminal)", error.getText().toString());

                repo.accountError = new NexusApiException(429, "RATE_LIMITED", "Too many requests; retry in 42 s", null);
                a.findViewById(R.id.submit).performClick();
                idle();
                assertEquals("Too many requests; retry in 42 s", error.getText().toString());

                TextView secondary = a.findViewById(R.id.secondary);
                assertEquals(a.getString(R.string.first_run_change_hub), secondary.getText().toString());
                repo.accountError = new NexusApiException(409, "CONFLICT", "This hub already has an account; sign in instead", null);
                a.findViewById(R.id.submit).performClick();
                idle();
                assertEquals("This hub already has an account; sign in instead", error.getText().toString());
                assertEquals(a.getString(R.string.first_run_sign_in), secondary.getText().toString());
                secondary.performClick();
                assertEquals(LoginActivity.class.getName(), shadowOf(a).getNextStartedActivity().getComponent().getClassName());
            });
        }
    }

    // ------------------------------------------------------------------ 4001 → sign-in with the reason

    @Test
    public void NFR_SEC_01_hubSignOutReturnsToSignInWithTheReason() {
        FakeRepository repo = TestApp.install(FakeRepository.withDevices());
        repo.signOutReason = "session revoked";
        Intent next;
        try (ActivityScenario<MainActivity> s = ActivityScenario.launch(MainActivity.class)) {
            Intent[] out = new Intent[1];
            s.onActivity(a -> {
                repo.connection.setValue(ConnectionState.UNAUTHENTICATED);
                idle();
                assertTrue(repo.calls.contains("clearSession"));
                out[0] = shadowOf(a).getNextStartedActivity();
            });
            next = out[0];
        }
        assertEquals(LoginActivity.class.getName(), next.getComponent().getClassName());
        assertEquals("session revoked", next.getStringExtra(LoginActivity.EXTRA_REASON));
        repo.server = com.nexus.core.ServerConfig.of("192.168.1.20", 3000);
        try (ActivityScenario<LoginActivity> s = ActivityScenario.launch(next.setClass(ctx, LoginActivity.class))) {
            s.onActivity(a -> {
                TextView notice = a.findViewById(R.id.notice);
                assertEquals(View.VISIBLE, notice.getVisibility());
                assertEquals("You were signed out: session revoked. Sign in again.", notice.getText().toString());
            });
        }
    }

    @Test
    public void FR_AUTH_01_aVoluntarySignOutShowsNoReason() {
        TestApp.install(signedOutHub(false));
        try (ActivityScenario<LoginActivity> s = ActivityScenario.launch(LoginActivity.intent(ctx, false, null))) {
            s.onActivity(a -> assertEquals(View.GONE, a.findViewById(R.id.notice).getVisibility()));
        }
    }

    // ------------------------------------------------------------------ account

    @Test
    public void FR_AUTH_04_accountShowsRoleAndSessionsWithThisPhoneFirst() {
        FakeRepository repo = TestApp.install(admin());
        repo.accountSessions.add(TestData.session("ses_01JF8Z3W5Q9V2K7M4N6P8R0002", "web", false));
        repo.accountSessions.add(TestData.session("ses_01JF8Z3W5Q9V2K7M4N6P8R0001", "android", true));
        try (ActivityScenario<AccountActivity> s = ActivityScenario.launch(AccountActivity.class)) {
            s.onActivity(a -> {
                idle();
                assertEquals("owner · Admin", ((TextView) a.findViewById(R.id.user)).getText().toString());
                assertEquals(View.VISIBLE, a.findViewById(R.id.users).getVisibility());
                RecyclerView list = a.findViewById(R.id.sessions);
                layout(list);
                assertEquals(2, list.getAdapter().getItemCount());
                List<String> t = texts(list);
                assertEquals("Android phone · this phone", t.get(0));
                assertEquals("Web browser", t.get(2));
                assertTrue(t.get(1).startsWith("Signed in Dec 23,"));

                // sign out one (the web session), confirmed first
                list.getChildAt(1).performClick();
                AlertDialog d = dialog();
                assertFalse(repo.calls.stream().anyMatch(c -> c.startsWith("revokeSession")));
                d.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertTrue(repo.calls.contains("revokeSession ses_01JF8Z3W5Q9V2K7M4N6P8R0002"));
                assertEquals(a.getString(R.string.account_session_revoked), ShadowToast.getTextOfLatestToast());
                assertEquals(1, list.getAdapter().getItemCount());
            });
        }
    }

    @Test
    public void FR_AUTH_04_signOutAllOthersAndSignOut() {
        FakeRepository repo = TestApp.install(admin());
        repo.accountSessions.add(TestData.session("ses_01JF8Z3W5Q9V2K7M4N6P8R0001", "android", true));
        repo.accountSessions.add(TestData.session("ses_01JF8Z3W5Q9V2K7M4N6P8R0002", "web", false));
        repo.accountSessions.add(TestData.session("ses_01JF8Z3W5Q9V2K7M4N6P8R0003", "web", false));
        try (ActivityScenario<AccountActivity> s = ActivityScenario.launch(AccountActivity.class)) {
            s.onActivity(a -> {
                idle();
                a.findViewById(R.id.sign_out_others).performClick();
                dialog().getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertTrue(repo.calls.contains("revokeOthers"));
                assertEquals("2 other sessions signed out.", ShadowToast.getTextOfLatestToast());
                a.findViewById(R.id.sign_out).performClick();
                idle();
                assertTrue(repo.calls.contains("logout"));
                assertEquals(LoginActivity.class.getName(), shadowOf(a).getNextStartedActivity().getComponent().getClassName());
            });
        }
    }

    @Test
    public void FR_AUTH_01_changePasswordShowsTheHubsMessage() {
        FakeRepository repo = TestApp.install(admin());
        try (ActivityScenario<AccountActivity> s = ActivityScenario.launch(AccountActivity.class)) {
            s.onActivity(a -> {
                idle();
                a.findViewById(R.id.change_password).performClick();
                AlertDialog d = dialog();
                ((TextView) d.findViewById(R.id.current)).setText("old-password");
                ((TextView) d.findViewById(R.id.new_password)).setText("new-password-1");
                ((TextView) d.findViewById(R.id.confirm)).setText("new-password-2");
                d.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertEquals(a.getString(R.string.account_passwords_differ), ShadowToast.getTextOfLatestToast());
                assertFalse(repo.calls.contains("changePassword"));

                a.findViewById(R.id.change_password).performClick();
                d = dialog();
                ((TextView) d.findViewById(R.id.current)).setText("nope");
                ((TextView) d.findViewById(R.id.new_password)).setText("new-password-1");
                ((TextView) d.findViewById(R.id.confirm)).setText("new-password-1");
                repo.accountError = new NexusApiException(403, "FORBIDDEN", "Current password is wrong", null);
                d.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertEquals("Current password is wrong", ShadowToast.getTextOfLatestToast());
                assertFalse("a 403 never signs the user out", repo.calls.contains("clearSession"));

                a.findViewById(R.id.change_password).performClick();
                d = dialog();
                ((TextView) d.findViewById(R.id.current)).setText("old-password");
                ((TextView) d.findViewById(R.id.new_password)).setText("new-password-1");
                ((TextView) d.findViewById(R.id.confirm)).setText("new-password-1");
                d.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertEquals(a.getString(R.string.account_password_changed), ShadowToast.getTextOfLatestToast());
            });
        }
    }

    @Test
    public void NFR_SEC_01_adminEntriesAreHiddenFromMembers() {
        FakeRepository repo = TestApp.install(FakeRepository.withDevices());
        repo.user.setValue(TestData.user(MEMBER_ID, "sam", "member"));
        try (ActivityScenario<AccountActivity> s = ActivityScenario.launch(AccountActivity.class)) {
            s.onActivity(a -> {
                idle();
                assertEquals("sam · Member", ((TextView) a.findViewById(R.id.user)).getText().toString());
                assertEquals(View.GONE, a.findViewById(R.id.users).getVisibility());
            });
        }
        ActivityController<MainActivity> c = Robolectric.buildActivity(MainActivity.class).setup();
        android.view.Menu menu = new org.robolectric.fakes.RoboMenu(ctx);
        c.get().onCreateOptionsMenu(menu);
        c.get().onPrepareOptionsMenu(menu);
        assertFalse(menu.findItem(R.id.action_users).isVisible());
        assertTrue(menu.findItem(R.id.action_account).isVisible());
        repo.user.setValue(TestData.user(ADMIN_ID, "owner", "admin"));
        c.get().onPrepareOptionsMenu(menu);
        assertTrue(menu.findItem(R.id.action_users).isVisible());
        c.pause().stop().destroy();
    }

    // ------------------------------------------------------------------ admin › users

    private static void choose(AlertDialog d, Context ctx, int label) {
        android.widget.ListView list = d.getListView();
        for (int i = 0; i < list.getAdapter().getCount(); i++) {
            if (ctx.getString(label).equals(list.getAdapter().getItem(i).toString())) {
                list.performItemClick(null, i, i);
                return;
            }
        }
        throw new AssertionError("no menu entry " + ctx.getString(label));
    }

    private static List<String> menu(AlertDialog d) {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < d.getListView().getAdapter().getCount(); i++) {
            out.add(d.getListView().getAdapter().getItem(i).toString());
        }
        return out;
    }

    /** Opens the actions of the row at {@code position}. */
    private static AlertDialog row(RecyclerView list, int position) {
        layout(list);
        list.getChildAt(position).performClick();
        return dialog();
    }

    private static FakeRepository adminWithStatuses() {
        FakeRepository repo = admin();
        repo.users.get(0).status = "active";
        repo.users.get(0).email = "owner@example.com";
        repo.users.get(1).status = "active";
        repo.users.get(1).email = "sam@example.com";
        return repo;
    }

    private static void invite(android.app.Activity a, String name, String email) {
        a.findViewById(R.id.action).performClick();
        AlertDialog form = dialog();
        ((TextView) form.findViewById(R.id.username)).setText(name);
        ((TextView) form.findViewById(R.id.email)).setText(email);
        form.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
        idle();
    }

    @Test
    public void FR_AUTH_01_inviteByEmailShowsStatusAndDeliveryThenResendAndRevoke() {
        FakeRepository repo = TestApp.install(adminWithStatuses());
        try (ActivityScenario<UsersActivity> s = ActivityScenario.launch(UsersActivity.class)) {
            s.onActivity(a -> {
                idle();
                assertEquals(View.GONE, a.findViewById(R.id.notice).getVisibility());
                RecyclerView list = a.findViewById(R.id.list);
                invite(a, "", "");
                assertEquals(a.getString(R.string.account_fields_missing), ShadowToast.getTextOfLatestToast());
                invite(a, "kim", "kim@example.com");
                assertTrue(repo.calls.contains("invite kim kim@example.com member"));
                assertEquals(a.getString(R.string.users_invited, "kim"), ShadowToast.getTextOfLatestToast());
                layout(list);
                assertEquals(3, list.getAdapter().getItemCount());
                List<String> t = texts(list);
                assertTrue(t.contains("Invited"));
                assertTrue(t.contains("Active"));
                assertTrue(t.stream().anyMatch(x -> x.contains("kim@example.com") && x.contains("Invitation: sending")));

                AlertDialog actions = row(list, 2);
                assertEquals(List.of("Make admin", "Resend invitation", "Revoke invitation"), menu(actions));
                choose(actions, a, R.string.users_resend);
                idle();
                assertTrue(repo.calls.stream().anyMatch(c -> c.startsWith("resend ")));
                assertEquals(a.getString(R.string.users_invite_resent, "kim"), ShadowToast.getTextOfLatestToast());

                choose(row(list, 2), a, R.string.users_revoke);
                AlertDialog confirm = dialog();
                assertFalse(repo.calls.stream().anyMatch(c -> c.startsWith("revokeInvitation")));
                confirm.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertTrue(repo.calls.stream().anyMatch(c -> c.startsWith("revokeInvitation ")));
                layout(list);
                assertEquals(2, list.getAdapter().getItemCount());

                repo.accountError = new NexusApiException(409, "CONFLICT", "Another account uses this email", null);
                invite(a, "kim", "sam@example.com");
                assertEquals("Another account uses this email", ShadowToast.getTextOfLatestToast());
            });
        }
    }

    @Test
    public void NFR_SEC_02_withMailOffTheLinkIsShownOnceWithCopyAndShare() {
        FakeRepository repo = TestApp.install(adminWithStatuses());
        repo.mailTransport = "none";
        try (ActivityScenario<UsersActivity> s = ActivityScenario.launch(UsersActivity.class)) {
            s.onActivity(a -> {
                idle();
                assertEquals(View.VISIBLE, a.findViewById(R.id.notice).getVisibility());
                invite(a, "kim", "kim@example.com");
                AlertDialog share = dialog();
                String link = ((TextView) share.findViewById(R.id.link)).getText().toString();
                assertTrue(link.contains("/join/"));
                share.findViewById(R.id.link_copy).performClick();
                ClipboardManager cb = ctx.getSystemService(ClipboardManager.class);
                assertEquals(link, cb.getPrimaryClip().getItemAt(0).getText().toString());
                share.findViewById(R.id.link_share).performClick();
                Intent chooser = shadowOf(a).getNextStartedActivity();
                Intent send = chooser.getParcelableExtra(Intent.EXTRA_INTENT);
                assertEquals(link, send.getStringExtra(Intent.EXTRA_TEXT));
                share.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                RecyclerView list = a.findViewById(R.id.list);
                layout(list);
                assertFalse("the link is not in the list", texts(list).stream().anyMatch(t -> t.contains("/join/")));
                assertTrue(texts(list).stream().anyMatch(t -> t.contains("share the link yourself")));

                // a reset link is shared the same way
                choose(row(list, 1), a, R.string.users_send_reset);
                dialog().getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertNotNull(dialog().findViewById(R.id.link));
                assertTrue(repo.calls.contains("sendReset " + MEMBER_ID));
            });
        }
    }

    @Test
    public void FR_AUTH_04_disableEnableSendResetChangeRoleAndDelete() {
        FakeRepository repo = TestApp.install(adminWithStatuses());
        try (ActivityScenario<UsersActivity> s = ActivityScenario.launch(UsersActivity.class)) {
            s.onActivity(a -> {
                idle();
                RecyclerView list = a.findViewById(R.id.list);
                AlertDialog own = row(list, 0);
                assertFalse("you cannot disable yourself", menu(own).contains("Disable"));
                own.dismiss();

                choose(row(list, 1), a, R.string.users_make_admin);
                AlertDialog role = dialog();
                assertTrue(texts(role.getWindow().getDecorView()).contains("Change sam to Admin?"));
                role.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertTrue(repo.calls.contains("setRole " + MEMBER_ID + " admin"));

                choose(row(list, 1), a, R.string.users_send_reset);
                dialog().getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertTrue(repo.calls.contains("sendReset " + MEMBER_ID));
                assertEquals(a.getString(R.string.users_reset_sent, "sam"), ShadowToast.getTextOfLatestToast());

                choose(row(list, 1), a, R.string.users_disable);
                AlertDialog disable = dialog();
                assertFalse(repo.calls.contains("disable " + MEMBER_ID));
                disable.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertTrue(repo.calls.contains("disable " + MEMBER_ID));
                layout(list);
                assertTrue(texts(list).contains("Disabled"));

                choose(row(list, 1), a, R.string.users_enable);
                idle();
                assertTrue(repo.calls.contains("enable " + MEMBER_ID));

                // an older account without an email still gets "set a password"
                repo.users.get(1).email = null;
                choose(row(list, 1), a, R.string.users_reset_password);
                AlertDialog reset = dialog();
                ((TextView) reset.findViewById(R.id.new_password)).setText("brand-new-pass");
                ((TextView) reset.findViewById(R.id.confirm)).setText("brand-new-pass");
                reset.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertTrue(repo.calls.contains("resetPassword " + MEMBER_ID));

                choose(row(list, 0), a, R.string.users_delete);
                AlertDialog del = dialog();
                repo.accountError = new NexusApiException(409, "CONFLICT", "You cannot delete your own account", null);
                del.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                assertEquals("You cannot delete your own account", ShadowToast.getTextOfLatestToast());
                layout(list);
                assertEquals(2, list.getAdapter().getItemCount());
            });
        }
    }

    @Test
    public void NFR_SEC_01_aMemberWhoReachesUsersSeesThe403Message() {
        FakeRepository repo = FakeRepository.withDevices();
        repo.user.setValue(TestData.user(MEMBER_ID, "sam", "member"));
        repo.accountError = new NexusApiException(403, "FORBIDDEN", "Only an admin can do this", null);
        TestApp.install(repo);
        try (ActivityScenario<UsersActivity> s = ActivityScenario.launch(UsersActivity.class)) {
            s.onActivity(a -> {
                idle();
                TextView error = a.findViewById(R.id.error);
                assertEquals(View.VISIBLE, error.getVisibility());
                assertEquals("Only an admin can do this", error.getText().toString());
                assertFalse(repo.calls.contains("clearSession"));
            });
        }
    }
}
