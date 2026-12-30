package com.nexus.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Looper;
import android.view.View;
import android.widget.TextView;
import androidx.appcompat.app.AlertDialog;
import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.testing.TestApp;
import com.nexus.android.testing.TestData;
import com.nexus.android.ui.account.AccountActivity;
import com.nexus.android.ui.account.AccountLinkActivity;
import com.nexus.android.ui.account.ChooseUsernameActivity;
import com.nexus.android.ui.account.ForgotPasswordActivity;
import com.nexus.android.ui.account.SignupActivity;
import com.nexus.android.ui.login.LoginActivity;
import com.nexus.android.ui.setup.ServerSetupActivity;
import com.nexus.core.NexusApiException;
import com.nexus.core.ServerConfig;
import com.nexus.core.dto.GoogleAccountStatus;
import com.nexus.core.dto.GoogleConfig;
import com.nexus.core.dto.GoogleSignupOffer;
import com.nexus.core.dto.SetupStatus;
import com.nexus.core.dto.User;
import java.util.Map;
import java.util.function.Consumer;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.shadows.ShadowDialog;

/** AND-010: the online hub, account pages and Google sign-up. */
@RunWith(AndroidJUnit4.class)
public class OnlineAccountsTest {
    private static final ServerConfig ONLINE = ServerConfig.parse("https://hub.example.com", "");
    private static final String TOKEN = "abcdefghijklmnopqrstuvwxyz012345";
    private static final String SECRET = "not-a-real-password";
    private static final String TICKET = "test-ticket-0123456789012345";
    private final Context ctx = ApplicationProvider.getApplicationContext();

    private static void idle() {
        shadowOf(Looper.getMainLooper()).idle();
    }

    private static FakeRepository signedOut() {
        FakeRepository r = new FakeRepository();
        r.server = ONLINE;
        SetupStatus s = new SetupStatus();
        s.needsSetup = false;
        s.signupOpen = true;
        s.recovery = true;
        s.emailRequired = true;
        s.google = new GoogleConfig();
        s.google.clientId = "client.apps.example";
        r.setupStatus = s;
        TestApp.install(r);
        AppContainer.from(ApplicationProvider.getApplicationContext()).onlineHub = ONLINE;
        AppContainer.from(ApplicationProvider.getApplicationContext()).google =
                (activity, clientId, nonce, callback) -> callback.onToken("id-" + nonce);
        return r;
    }

    private static GoogleSignupOffer offer() {
        GoogleSignupOffer o = new GoogleSignupOffer();
        o.ticket = TICKET;
        o.email = "meera@example.com";
        o.suggestedUsername = "meera";
        return o;
    }

    private static <T extends Activity> void open(Class<T> screen, Consumer<T> body) {
        try (ActivityScenario<T> s = ActivityScenario.launch(screen)) {
            s.onActivity(a -> {
                idle();
                body.accept(a);
            });
        }
    }

    private static String textOf(Activity a, int id) {
        return ((TextView) a.findViewById(id)).getText().toString();
    }

    private static void type(Activity a, int id, String value) {
        ((TextView) a.findViewById(id)).setText(value);
    }

    private static void click(Activity a, int id) {
        a.findViewById(id).performClick();
        idle();
    }

    private static int visibility(Activity a, int id) {
        return a.findViewById(id).getVisibility();
    }

    private static String started(Activity a) {
        Intent next = shadowOf(a).getNextStartedActivity();
        return next == null || next.getComponent() == null ? null : next.getComponent().getClassName();
    }

    @Test
    public void theOnlineHubIsHiddenBehindAdvanced() {
        signedOut();
        open(LoginActivity.class, a -> {
            assertEquals(View.GONE, visibility(a, R.id.server));
            assertEquals(View.GONE, visibility(a, R.id.change_server));
            assertEquals(View.GONE, visibility(a, R.id.own_hub));
            click(a, R.id.advanced);
            assertEquals(View.VISIBLE, visibility(a, R.id.own_hub));
            assertEquals("already on the online hub", View.GONE, visibility(a, R.id.online_hub));
            click(a, R.id.own_hub);
            assertEquals(ServerSetupActivity.class.getName(), started(a));
        });
    }

    @Test
    public void aBuildWithoutAnOnlineHubKeepsChangeHub() {
        signedOut();
        AppContainer.from(ctx).onlineHub = null;
        open(LoginActivity.class, a -> {
            assertEquals(View.VISIBLE, visibility(a, R.id.change_server));
            assertEquals(View.VISIBLE, visibility(a, R.id.server));
            assertEquals(View.GONE, visibility(a, R.id.advanced));
        });
    }

    @Test
    public void NFR_SEC_01_anUnknownGoogleAccountGoesOnToChooseAUsername() {
        FakeRepository repo = signedOut();
        repo.signupOffer = offer();
        open(LoginActivity.class, a -> {
            click(a, R.id.google);
            assertTrue(repo.calls.contains("googleNonce"));
            assertEquals(java.util.List.of(repo.nonce), repo.googleNonces);
            assertTrue(repo.calls.contains("googleSignIn id-" + repo.nonce));
            Intent next = shadowOf(a).getNextStartedActivity();
            assertEquals(ChooseUsernameActivity.class.getName(), next.getComponent().getClassName());
            assertNull("the ticket is not in the intent", next.getExtras());
            assertEquals(TICKET, AppContainer.from(ctx).googleSignup.ticket);
        });
    }

    @Test
    public void anEmailThatAlreadyHasAnAccountIsToldToSignInAndLink() {
        FakeRepository repo = signedOut();
        repo.accountError = new NexusApiException(409, "CONFLICT", "taken", Map.of("reason", "email_in_use"));
        open(LoginActivity.class, a -> {
            click(a, R.id.google);
            assertEquals("You already have an account. Sign in, then link Google.", textOf(a, R.id.error));
        });
    }

    @Test
    public void NFR_SEC_01_chooseUsernamePrefillsAndKeepsTheTicketOutOfSavedState() {
        FakeRepository repo = signedOut();
        AppContainer.from(ctx).googleSignup = offer();
        try (ActivityScenario<ChooseUsernameActivity> s = ActivityScenario.launch(ChooseUsernameActivity.class)) {
            s.onActivity(a -> {
                idle();
                assertEquals("meera", textOf(a, R.id.username));
                type(a, R.id.password, SECRET);
                click(a, R.id.submit);
                assertEquals(ctx.getString(R.string.account_fields_missing), textOf(a, R.id.error));
                repo.accountError = new NexusApiException(409, "CONFLICT", "taken", Map.of("reason", "username_taken"));
                type(a, R.id.password, "");
                click(a, R.id.submit);
                assertEquals(ctx.getString(R.string.signup_username_taken), textOf(a, R.id.error));
                click(a, R.id.submit);
                assertTrue(repo.calls.contains("googleSignUp " + TICKET + " meera null"));
                assertEquals(MainActivity.class.getName(), started(a));
                assertNull(AppContainer.from(ctx).googleSignup);
                Bundle state = new Bundle();
                androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().callActivityOnSaveInstanceState(a, state);
                android.os.Parcel parcel = android.os.Parcel.obtain();
                state.writeToParcel(parcel, 0);
                assertTrue(!new String(parcel.marshall(), java.nio.charset.StandardCharsets.UTF_16LE).contains(TICKET));
                parcel.recycle();
            });
        }
    }

    @Test
    public void aDeadOrMissingTicketSaysStartAgain() {
        FakeRepository repo = signedOut();
        open(ChooseUsernameActivity.class, a -> assertEquals(View.VISIBLE, visibility(a, R.id.expired)));
        AppContainer.from(ctx).googleSignup = offer();
        repo.accountError = new NexusApiException(410, "GONE", "gone", null);
        open(ChooseUsernameActivity.class, a -> {
            click(a, R.id.submit);
            assertEquals(View.VISIBLE, visibility(a, R.id.expired));
            assertEquals(View.GONE, visibility(a, R.id.form));
        });
    }

    @Test
    public void signUpAsksForAnEmailWhenTheHubNeedsOne() {
        FakeRepository repo = signedOut();
        open(SignupActivity.class, a -> {
            assertEquals(View.VISIBLE, visibility(a, R.id.signup_email_layout));
            assertEquals(View.GONE, visibility(a, R.id.no_email));
            type(a, R.id.username, "meera");
            type(a, R.id.password, SECRET);
            type(a, R.id.confirm, SECRET);
            click(a, R.id.submit);
            assertEquals(ctx.getString(R.string.signup_email_missing), textOf(a, R.id.error));
            type(a, R.id.signup_email, " meera@example.com ");
            click(a, R.id.submit);
            assertEquals(java.util.List.of("meera@example.com"), repo.signupEmails);
        });
        open(SignupActivity.class, a -> {
            click(a, R.id.have_account);
            assertEquals(ForgotPasswordActivity.class.getName(), started(a));
        });
    }

    @Test
    public void forgotPasswordGivesTheSameNeutralAnswer() {
        FakeRepository repo = signedOut();
        open(ForgotPasswordActivity.class, a -> {
            click(a, R.id.submit);
            assertEquals(ctx.getString(R.string.forgot_missing), textOf(a, R.id.error));
            type(a, R.id.identifier, " nobody@example.com ");
            click(a, R.id.submit);
            assertTrue(repo.calls.contains("forgot nobody@example.com"));
            assertTrue(textOf(a, R.id.message).startsWith("If an account matches"));
            assertEquals(View.GONE, visibility(a, R.id.form));
        });
    }

    @Test
    public void forgotPasswordSaysWhenTheHubCannotSendMail() {
        FakeRepository repo = signedOut();
        repo.setupStatus.recovery = null;
        open(ForgotPasswordActivity.class, a -> {
            assertEquals(ctx.getString(R.string.forgot_no_mail), textOf(a, R.id.message));
            assertEquals(View.GONE, visibility(a, R.id.form));
        });
    }

    @Test
    public void NFR_SEC_01_anEmailIsConfirmedOnlyByTheButton() {
        FakeRepository repo = signedOut();
        Intent link = AccountLinkActivity.intent(ctx, "https://hub.example.com/verify/" + TOKEN);
        try (ActivityScenario<AccountLinkActivity> s = ActivityScenario.launch(link)) {
            s.onActivity(a -> {
                idle();
                assertEquals(ctx.getString(R.string.verify_ask), textOf(a, R.id.message));
                assertTrue("opening sends nothing", !repo.calls.contains("verifyEmail " + TOKEN));
                repo.accountError = new NexusApiException(409, "CONFLICT", "Another account has this address", null);
                click(a, R.id.action);
                assertEquals("Another account has this address", textOf(a, R.id.error));
                assertEquals(View.VISIBLE, visibility(a, R.id.error));
                click(a, R.id.action);
                assertEquals(ctx.getString(R.string.verify_done), textOf(a, R.id.message));
            });
        }
    }

    @Test
    public void linksToTheBuildsHubOpenTheApp() {
        // The host is a build value; without one the manifest names a host that never resolves.
        String host = BuildConfig.HUB_URL.isEmpty() ? "hub.invalid" : Uri.parse(BuildConfig.HUB_URL).getHost();
        for (String path : new String[] {"verify", "reset", "join"}) {
            Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse("https://" + host + "/" + path + "/" + TOKEN))
                    .addCategory(Intent.CATEGORY_BROWSABLE)
                    .setPackage(ctx.getPackageName());
            assertNotNull(path, ctx.getPackageManager().resolveActivity(view, 0));
        }
    }

    @Test
    public void theEmailBannerResendsAndChanges() {
        FakeRepository repo = TestApp.install(FakeRepository.withDevices());
        User u = TestData.user("usr_01JF8Z3W5Q9V2K7M4N6P8R0002", "sam", "member");
        u.pendingEmail = "new@example.com";
        repo.user.setValue(u);
        open(MainActivity.class, a -> {
            assertEquals(View.VISIBLE, visibility(a, R.id.email_banner));
            assertTrue(textOf(a, R.id.email_banner_text).contains("new@example.com"));
            click(a, R.id.email_resend);
            assertTrue(repo.calls.contains("resend"));
            click(a, R.id.email_change);
            AlertDialog d = (AlertDialog) ShadowDialog.getLatestDialog();
            ((TextView) d.findViewById(R.id.new_email)).setText("other@example.com");
            ((TextView) d.findViewById(R.id.current)).setText(SECRET);
            d.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
            idle();
            assertTrue(repo.calls.contains("setEmail other@example.com " + SECRET));
        });
    }

    @Test
    public void deletingAnAccountAsksForThePasswordAndShowsARefusal() {
        FakeRepository repo = TestApp.install(FakeRepository.withDevices());
        open(AccountActivity.class, a -> {
            repo.accountError = new NexusApiException(409, "CONFLICT", "Home would have no admin left.",
                    Map.of("reason", "last_network_admin"));
            click(a, R.id.delete_account);
            AlertDialog d = (AlertDialog) ShadowDialog.getLatestDialog();
            ((TextView) d.findViewById(R.id.current)).setText(SECRET);
            d.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
            idle();
            assertEquals("Home would have no admin left.", textOf(a, R.id.error));
            assertTrue(repo.calls.contains("deleteAccount " + SECRET + " null"));
        });
    }

    @Test
    public void aGoogleOnlyAccountIsDeletedWithAFreshGoogleSignIn() {
        FakeRepository repo = TestApp.install(FakeRepository.withDevices());
        SetupStatus s = new SetupStatus();
        s.needsSetup = false;
        s.google = new GoogleConfig();
        s.google.clientId = "client.apps.example";
        repo.setupStatus = s;
        GoogleAccountStatus g = new GoogleAccountStatus();
        g.configured = true;
        g.linked = true;
        g.hasPassword = false;
        repo.google.setValue(g);
        AppContainer.from(ctx).google = (activity, clientId, nonce, callback) -> callback.onToken("id-" + nonce);
        open(AccountActivity.class, a -> {
            click(a, R.id.delete_account);
            ((AlertDialog) ShadowDialog.getLatestDialog()).getButton(AlertDialog.BUTTON_POSITIVE).performClick();
            idle();
            assertTrue(repo.calls.contains("deleteAccount null id-" + repo.nonce));
        });
    }

    @Test
    public void typingHttpsMovesThePortTo443() {
        TestApp.install(new FakeRepository());
        open(ServerSetupActivity.class, a -> {
            type(a, R.id.host, "https://hub.example.com");
            assertEquals("443", textOf(a, R.id.port));
            type(a, R.id.host, "192.168.1.20");
            assertEquals("3000", textOf(a, R.id.port));
        });
    }
}
