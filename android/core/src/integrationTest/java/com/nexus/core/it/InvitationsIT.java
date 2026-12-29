package com.nexus.core.it;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import com.nexus.core.AccountUrl;
import com.nexus.core.ApiClient;
import com.nexus.core.NexusApiException;
import com.nexus.core.dto.AccountTokenInfo;
import com.nexus.core.dto.LoginResponse;
import com.nexus.core.dto.User;
import com.nexus.core.dto.UserList;
import com.nexus.core.testing.Await;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * AND-007 against a REAL hub (ADR-0014): admin invites → the token is read from the .eml in the
 * hub's {@code outbox/} → join with a password → signed in; password reset; Google sign-in and
 * join through {@link TestIssuer}; disable, resend and revoke.
 *
 * <p>Start the hub with {@code NEXUS_ENV=test NEXUS_MAIL_TRANSPORT=file NEXUS_OIDC_TEST_ISSUER=
 * http://127.0.0.1:<oidcPort> NEXUS_GOOGLE_CLIENT_ID=test-client.apps.example} and an admin
 * ({@code NEXUS_BOOTSTRAP_*}), then pass {@code -PnexusUrl -PnexusUser -PnexusPassword
 * -PnexusDataDir=<the hub's data dir> -PnexusOidcPort=<oidcPort>}. One password login.
 */
class InvitationsIT {
    private static final String CLIENT_ID = "test-client.apps.example";
    private static final String DATA_DIR = System.getProperty("nexus.dataDir", "");
    private static final String OIDC_PORT = System.getProperty("nexus.oidcPort", "");

    private final Set<String> usedLinks = new HashSet<>();

    private static String password() {
        return "it-" + UUID.randomUUID();
    }

    private static ApiClient client(LoginResponse session) {
        return Hub.client(new AtomicReference<>(session == null ? null : session.token));
    }

    /** The newest unused link of this kind mailed to {@code email}. */
    private AccountUrl mailed(String email, AccountUrl.Kind kind) throws Exception {
        Pattern link = Pattern.compile(
                "https?://[^\\s\"<>]+/" + (kind == AccountUrl.Kind.JOIN ? "join" : "reset") + "/[A-Za-z0-9_-]{43}");
        AtomicReference<String> found = new AtomicReference<>();
        Await.until(kind + " mail for " + email, Duration.ofSeconds(10), () -> {
            try (Stream<Path> files = Files.list(Path.of(DATA_DIR, "outbox"))) {
                for (Path file : files.toList()) {
                    String mail = Files.readString(file, StandardCharsets.ISO_8859_1)
                            .replaceAll("=\r?\n", "").replace("=3D", "="); // quoted-printable
                    if (!mail.contains("To: " + email)) continue;
                    Matcher m = link.matcher(mail);
                    if (m.find() && !usedLinks.contains(m.group())) found.set(m.group());
                }
            } catch (IOException | UncheckedIOException e) {
                return false; // no outbox yet, or a file still being written
            }
            return found.get() != null;
        });
        usedLinks.add(found.get());
        return AccountUrl.parse(found.get());
    }

    @Test
    @DisplayName("[FR-AUTH-01][FR-AUTH-04][NFR-SEC-01][NFR-SEC-02] invite → mail → join → signed in; reset; Google; disable/resend/revoke")
    void invitationsFlow() throws Exception {
        Hub.require();
        assumeTrue(!DATA_DIR.isBlank() && !OIDC_PORT.isBlank(), "nexusDataDir / nexusOidcPort not set: InvitationsIT skipped");
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        String sam = "sam-" + suffix;
        String samMail = sam + "@example.com";
        String kim = "kim-" + suffix;
        String kimMail = kim + "@example.com";

        try (TestIssuer issuer = new TestIssuer(Integer.parseInt(OIDC_PORT)); Hub.Session admin = Hub.login()) {
            assertThat(admin.api.setupStatus().google.clientId).isEqualTo(CLIENT_ID);

            // ---- invite → join with a password ----
            User invited = admin.api.inviteUser(sam, samMail, "member");
            assertThat(invited.status).isEqualTo("invited");
            assertThat(invited.invitation.link).as("mail is on: the link only travels by email").isNull();
            assertThat(admin.api.userList().mail.transport).isEqualTo("file");
            AccountUrl join = mailed(samMail, AccountUrl.Kind.JOIN);
            AccountTokenInfo info = client(null).joinInfo(join.token());
            assertThat(info.name).isEqualTo(sam);
            assertThat(info.email).isEqualTo(samMail);
            LoginResponse joined = client(null).join(join.token(), password());
            assertThat(joined.token).isNotBlank();
            assertThat(joined.user.status).isEqualTo("active");
            assertThat(joined.session.clientType).isEqualTo("android");
            assertThat(client(joined).me().user.username).isEqualTo(sam);
            NexusApiException used = catchThrowableOfType(NexusApiException.class, () -> client(null).joinInfo(join.token()));
            assertThat(used.isGone()).isTrue();

            // ---- Google: an email that was never invited is refused ----
            String strangerToken = issuer.idToken(CLIENT_ID, "sub-x-" + suffix, "nobody-" + suffix + "@example.com");
            NexusApiException stranger = catchThrowableOfType(NexusApiException.class,
                    () -> client(null).googleSignIn(strangerToken));
            assertThat(stranger.isForbidden()).isTrue();
            assertThat(stranger.userMessage()).isEqualTo("Ask an admin to invite this email");

            // ---- reset ----
            admin.api.sendPasswordReset(invited.id);
            AccountUrl reset = mailed(samMail, AccountUrl.Kind.RESET);
            assertThat(client(null).resetInfo(reset.token()).email).isEqualTo(samMail);
            client(null).completeReset(reset.token(), password());
            NexusApiException ended = catchThrowableOfType(NexusApiException.class, () -> client(joined).me());
            assertThat(ended.isUnauthenticated()).isTrue();

            // ---- resend, then join with Google, then Google sign-in ----
            User second = admin.api.inviteUser(kim, kimMail, "member");
            AccountUrl first = mailed(kimMail, AccountUrl.Kind.JOIN);
            admin.api.resendInvitation(second.id);
            AccountUrl resent = mailed(kimMail, AccountUrl.Kind.JOIN);
            NexusApiException replaced = catchThrowableOfType(NexusApiException.class, () -> client(null).joinInfo(first.token()));
            assertThat(replaced.isGone()).isTrue();
            String idToken = issuer.idToken(CLIENT_ID, "sub-kim-" + suffix, kimMail);
            LoginResponse viaGoogle = client(null).joinWithGoogle(resent.token(), idToken);
            assertThat(viaGoogle.user.username).isEqualTo(kim);
            assertThat(client(null).googleSignIn(idToken).token).isNotBlank();

            // ---- disable / enable ----
            assertThat(admin.api.disableUser(second.id).status).isEqualTo("disabled");
            NexusApiException disabled = catchThrowableOfType(NexusApiException.class, () -> client(null).googleSignIn(idToken));
            assertThat(disabled.isForbidden()).isTrue();
            assertThat(disabled.userMessage()).contains("disabled");
            assertThat(admin.api.enableUser(second.id).status).isEqualTo("active");

            // ---- revoke an invitation ----
            User third = admin.api.inviteUser("lee-" + suffix, "lee-" + suffix + "@example.com", "member");
            AccountUrl revoked = mailed("lee-" + suffix + "@example.com", AccountUrl.Kind.JOIN);
            admin.api.revokeInvitation(third.id);
            NexusApiException gone = catchThrowableOfType(NexusApiException.class, () -> client(null).joinInfo(revoked.token()));
            assertThat(gone.isGone()).isTrue();

            UserList users = admin.api.userList();
            assertThat(users.items).extracting(u -> u.id).contains(invited.id, second.id).doesNotContain(third.id);
            admin.api.deleteUser(invited.id);
            admin.api.deleteUser(second.id);
        }
    }
}
