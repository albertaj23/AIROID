package com.nexus.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertFalse;
import static org.robolectric.Shadows.shadowOf;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Looper;
import android.view.View;
import android.widget.TextView;
import androidx.appcompat.app.AlertDialog;
import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.nexus.android.system.GoogleIdTokens;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.testing.TestApp;
import com.nexus.android.ui.account.AccountLinkActivity;
import com.nexus.android.ui.login.LoginActivity;
import com.nexus.android.ui.setup.ServerSetupActivity;
import com.nexus.core.NexusApiException;
import com.nexus.core.ServerConfig;
import com.nexus.core.dto.GoogleConfig;
import com.nexus.core.dto.SetupStatus;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.shadows.ShadowDialog;

/** AND-007: "Continue with Google", join and reset links (ADR-0014), with a fake Credential Manager. */
@RunWith(AndroidJUnit4.class)
public class AccountLinkScreensTest {
    private static final String TOKEN = "fake-link-token-0123456789";
    private static final String JOIN = "nexus://join?token=" + TOKEN;
    private static final String CLIENT_ID = "test-client.apps.example";
    private final Context ctx = ApplicationProvider.getApplicationContext();

    /** Answers at once with a token or a failure. */
    private static final class FakeGoogle implements GoogleIdTokens {
        String token = "fake-id-token";
        Failure failure;
        final List<String> clientIds = new ArrayList<>();

        @Override
        public void request(Activity activity, String serverClientId, String nonce, Callback callback) {
            clientIds.add(serverClientId);
            if (failure != null) callback.onFailure(failure);
            else callback.onToken(token);
        }
    }

    private static void idle() {
        shadowOf(Looper.getMainLooper()).idle();
    }

    private static FakeRepository hub(boolean googleConfigured) {
        FakeRepository repo = new FakeRepository();
        repo.server = ServerConfig.of("192.168.1.20", 3000);
        SetupStatus s = new SetupStatus();
        s.needsSetup = false;
        if (googleConfigured) {
            s.google = new GoogleConfig();
            s.google.clientId = CLIENT_ID;
        }
        repo.setupStatus = s;
        return repo;
    }

    private static FakeGoogle install(FakeRepository repo) {
        TestApp.install(repo);
        FakeGoogle google = new FakeGoogle();
        ((NexusApp) ApplicationProvider.getApplicationContext()).container().google = google;
        return google;
    }

    private static String textOf(Activity a, int id) {
        return ((TextView) a.findViewById(id)).getText().toString();
    }

    private static void type(Activity a, int id, String value) {
        ((TextView) a.findViewById(id)).setText(value);
    }

    private static String started(Activity a) {
        Intent next = shadowOf(a).getNextStartedActivity();
        return next == null || next.getComponent() == null ? null : next.getComponent().getClassName();
    }

    private void open(String link, java.util.function.Consumer<AccountLinkActivity> body) {
        try (ActivityScenario<AccountLinkActivity> s = ActivityScenario.launch(AccountLinkActivity.intent(ctx, link))) {
            s.onActivity(a -> {
                idle();
                body.accept(a);
            });
        }
    }

    // ------------------------------------------------------------------ sign-in

    @Test
    public void FR_AUTH_01_googleButtonOnlyWhenTheHubHasItConfigured() {
        install(hub(false));
        try (ActivityScenario<LoginActivity> s = ActivityScenario.launch(LoginActivity.class)) {
            s.onActivity(a -> {
                idle();
                assertEquals(View.GONE, a.findViewById(R.id.google).getVisibility());
                assertEquals(View.VISIBLE, a.findViewById(R.id.login).getVisibility());
            });
        }
    }

    @Test
    public void FR_AUTH_01_continueWithGoogleSendsTheIdTokenAndOpensTheDevices() {
        FakeRepository repo = hub(true);
        FakeGoogle google = install(repo);
        try (ActivityScenario<LoginActivity> s = ActivityScenario.launch(LoginActivity.class)) {
            s.onActivity(a -> {
                idle();
                a.findViewById(R.id.google).performClick();
                idle();
                assertEquals(List.of(CLIENT_ID), google.clientIds);
                assertTrue(repo.calls.contains("googleSignIn fake-id-token"));
                assertTrue(repo.calls.contains("startRealtime"));
                assertEquals(MainActivity.class.getName(), started(a));
            });
        }
    }

    @Test
    public void NFR_SEC_01_googleSignInProblemsAreExplained() {
        FakeRepository repo = hub(true);
        FakeGoogle google = install(repo);
        try (ActivityScenario<LoginActivity> s = ActivityScenario.launch(LoginActivity.class)) {
            s.onActivity(a -> {
                idle();
                View button = a.findViewById(R.id.google);
                for (GoogleIdTokens.Failure f : GoogleIdTokens.Failure.values()) {
                    google.failure = f;
                    button.performClick();
                    idle();
                    int expected = f == GoogleIdTokens.Failure.CANCELLED ? R.string.google_cancelled
                            : f == GoogleIdTokens.Failure.HUB_UNREACHABLE ? R.string.google_hub_unreachable
                            : f == GoogleIdTokens.Failure.NO_ACCOUNT ? R.string.google_no_account : R.string.google_failed;
                    assertEquals(a.getString(expected), textOf(a, R.id.error));
                    assertTrue(button.isEnabled());
                }
                google.failure = null;
                for (String message : new String[] {"Ask an admin to invite this email", "This account is disabled"}) {
                    repo.accountError = new NexusApiException(403, "FORBIDDEN", message, null);
                    button.performClick();
                    idle();
                    assertEquals(message, textOf(a, R.id.error));
                }
                assertNull(started(a));
            });
        }
    }

    @Test
    public void FR_AUTH_01_aPastedLinkOpensTheLinkScreen() {
        install(hub(false));
        try (ActivityScenario<LoginActivity> s = ActivityScenario.launch(LoginActivity.class)) {
            s.onActivity(a -> {
                idle();
                a.findViewById(R.id.use_link).performClick();
                idle();
                AlertDialog d = (AlertDialog) ShadowDialog.getLatestDialog();
                ((TextView) d.findViewById(R.id.link_input)).setText("  " + JOIN + " ");
                d.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                idle();
                Intent next = shadowOf(a).getNextStartedActivity();
                assertEquals(AccountLinkActivity.class.getName(), next.getComponent().getClassName());
                assertEquals(JOIN, next.getDataString());
            });
        }
    }

    // ------------------------------------------------------------------ manifest

    @Test
    public void FR_AUTH_01_joinAndResetLinksResolveToTheApp() {
        for (String link : new String[] {JOIN, "nexus://reset?token=" + TOKEN,
                "http://192.168.1.20:3000/join/" + TOKEN, "https://hub.example/reset/" + TOKEN}) {
            Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse(link))
                    .addCategory(Intent.CATEGORY_BROWSABLE).setPackage(ctx.getPackageName());
            List<ResolveInfo> found = ctx.getPackageManager().queryIntentActivities(view, 0);
            assertEquals(link, 1, found.size());
            assertEquals(AccountLinkActivity.class.getName(), found.get(0).activityInfo.name);
        }
        Intent other = new Intent(Intent.ACTION_VIEW, Uri.parse("http://192.168.1.20:3000/devices"))
                .setPackage(ctx.getPackageName());
        assertTrue(ctx.getPackageManager().queryIntentActivities(other, 0).isEmpty());
    }

    // ------------------------------------------------------------------ join

    @Test
    public void FR_AUTH_01_joinShowsWhoItIsForAndSetsAPassword() {
        FakeRepository repo = hub(false);
        install(repo);
        open(JOIN, a -> {
            assertTrue(textOf(a, R.id.who).contains("sam@example.com"));
            assertTrue(textOf(a, R.id.expiry).contains("Dec 28"));
            assertEquals(View.GONE, a.findViewById(R.id.google).getVisibility());
            type(a, R.id.password, "a-long-password");
            type(a, R.id.confirm, "another-password");
            a.findViewById(R.id.submit).performClick();
            idle();
            assertEquals(a.getString(R.string.account_passwords_differ), textOf(a, R.id.error));
            type(a, R.id.confirm, "a-long-password");
            repo.accountError = new NexusApiException(429, "RATE_LIMITED", "Too many requests", null);
            a.findViewById(R.id.submit).performClick();
            idle();
            assertEquals("Too many requests", textOf(a, R.id.error));
            a.findViewById(R.id.submit).performClick();
            idle();
            assertTrue(repo.calls.contains("join " + TOKEN));
            assertTrue(repo.calls.contains("startRealtime"));
            assertEquals(MainActivity.class.getName(), started(a));
        });
    }

    @Test
    public void FR_AUTH_01_joinWithGoogle() {
        FakeRepository repo = hub(true);
        install(repo);
        open("http://192.168.1.20:3000/join/" + TOKEN, a -> {
            a.findViewById(R.id.google).performClick();
            idle();
            assertTrue(repo.calls.contains("joinWithGoogle " + TOKEN + " fake-id-token"));
            assertEquals(MainActivity.class.getName(), started(a));
        });
    }

    @Test
    public void NFR_SEC_01_anExpiredLinkSaysSo() {
        FakeRepository repo = hub(true);
        repo.linkError = new NexusApiException(410, "GONE", "This link has been used or has expired", null);
        install(repo);
        open(JOIN, a -> {
            assertEquals(a.getString(R.string.link_join_expired), textOf(a, R.id.message));
            assertEquals(View.GONE, a.findViewById(R.id.form).getVisibility());
        });
    }

    @Test
    public void FR_AUTH_01_aLinkThatExpiresWhileFillingTheFormSaysSo() {
        FakeRepository repo = hub(false);
        install(repo);
        open(JOIN, a -> {
            type(a, R.id.password, "a-long-password");
            type(a, R.id.confirm, "a-long-password");
            repo.accountError = new NexusApiException(410, "GONE", "gone", null);
            a.findViewById(R.id.submit).performClick();
            idle();
            assertEquals(a.getString(R.string.link_join_expired), textOf(a, R.id.message));
        });
    }

    @Test
    public void NFR_SEC_01_anotherHubIsContactedOnlyAfterConfirming() {
        FakeRepository repo = hub(false);
        install(repo);
        open("http://10.0.0.9:3000/join/" + TOKEN, a -> {
            assertTrue(textOf(a, R.id.message).contains("10.0.0.9:3000"));
            assertFalse(repo.calls.stream().anyMatch(c -> c.startsWith("linkInfo") || c.startsWith("saveServer")));
            a.findViewById(R.id.action).performClick();
            idle();
            assertTrue(repo.calls.contains("saveServer 10.0.0.9:3000"));
            assertEquals(View.VISIBLE, a.findViewById(R.id.form).getVisibility());
        });
    }

    @Test
    public void FR_AUTH_01_withoutAHubTheLinkWaitsForTheConnectScreen() {
        FakeRepository repo = new FakeRepository();
        install(repo);
        NexusApp app = ApplicationProvider.getApplicationContext();
        open(JOIN, a -> {
            a.findViewById(R.id.action).performClick();
            assertEquals(ServerSetupActivity.class.getName(), started(a));
            assertEquals(JOIN, app.container().pendingLink);
        });
        repo.server = ServerConfig.of("192.168.1.20", 3000);
        try (ActivityScenario<LoginActivity> s = ActivityScenario.launch(LoginActivity.class)) {
            s.onActivity(a -> {
                idle();
                assertEquals(AccountLinkActivity.class.getName(), started(a));
                assertNull(app.container().pendingLink);
            });
        }
    }

    @Test
    public void NFR_SEC_01_anUnusableLinkAndAnUnreachableHub() {
        FakeRepository repo = hub(false);
        install(repo);
        open("nexus://join?token=short", a -> {
            assertNotNull(textOf(a, R.id.message));
            assertEquals(View.GONE, a.findViewById(R.id.action).getVisibility());
            assertFalse(repo.calls.stream().anyMatch(c -> c.startsWith("linkInfo") || c.startsWith("saveServer")));
        });
        repo.linkError = new com.nexus.core.ConnectivityException(new java.io.IOException("down"));
        open(JOIN, a -> {
            assertEquals(a.getString(R.string.error_unreachable), textOf(a, R.id.message));
            repo.linkError = null;
            a.findViewById(R.id.action).performClick();
            idle();
            assertEquals(View.VISIBLE, a.findViewById(R.id.form).getVisibility());
        });
    }

    // ------------------------------------------------------------------ reset

    @Test
    public void NFR_SEC_02_resetSetsANewPasswordWithoutSigningIn() {
        FakeRepository repo = hub(true);
        install(repo);
        open("http://192.168.1.20:3000/reset/" + TOKEN, a -> {
            assertEquals(a.getString(R.string.link_reset_title), ((AccountLinkActivity) a).getSupportActionBar().getTitle().toString());
            assertEquals(View.GONE, a.findViewById(R.id.google).getVisibility());
            type(a, R.id.password, "a-new-long-password");
            type(a, R.id.confirm, "a-new-long-password");
            a.findViewById(R.id.submit).performClick();
            idle();
            assertTrue(repo.calls.contains("completeReset " + TOKEN));
            assertFalse(repo.loggedIn);
            assertEquals(a.getString(R.string.link_reset_done), textOf(a, R.id.message));
            a.findViewById(R.id.close).performClick();
            assertEquals(LoginActivity.class.getName(), started(a));
        });
    }
}
