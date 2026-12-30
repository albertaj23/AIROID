package com.nexus.core.it;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.nexus.core.ApiClient;
import com.nexus.core.NexusApiException;
import com.nexus.core.dto.LoginRequest;
import com.nexus.core.dto.LoginResponse;
import com.nexus.core.dto.SetupStatus;
import com.nexus.core.testing.Await;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * AND-010 against a REAL hub that writes its mail to files: sign up with an email address, confirm
 * it, forget the password, reset it, delete the account. Needs {@code -PnexusDataDir} and a hub
 * started with {@code NEXUS_ENV=test NEXUS_MAIL_TRANSPORT=file}.
 */
class AccountPagesIT {
    private static final String DATA_DIR = System.getProperty("nexus.dataDir", "");

    private static String password() {
        return "pw-" + UUID.randomUUID(); // generated per run
    }

    @Test
    @DisplayName("[FR-AUTH-01][NFR-SEC-01] sign-up by email, confirmation, password reset and account deletion")
    void accountPages() throws Exception {
        Hub.require();
        Assumptions.assumeTrue(!DATA_DIR.isBlank(), "nexusDataDir not set: AccountPagesIT reads the hub's outbox");
        String name = "meera" + UUID.randomUUID().toString().substring(0, 8);
        String email = name + "@example.com";
        String first = password();

        AtomicReference<String> token = new AtomicReference<>();
        ApiClient api = Hub.client(token);
        SetupStatus setup = api.setupStatus();
        assertThat(setup.recovery).isTrue();
        LoginResponse made = api.signup(name, first, email);
        token.set(made.token);
        assertThat(made.user.pendingEmail).isEqualTo(email);

        api.verifyEmail(mailedToken(email, "verify"));
        assertThat(api.me().user.email).isEqualTo(email);
        assertThat(api.me().user.pendingEmail).isNull();

        ApiClient anonymous = Hub.client(new AtomicReference<>());
        anonymous.forgotPassword("nobody-" + name); // the same answer for a stranger
        anonymous.forgotPassword(email);
        String second = password();
        anonymous.completeReset(mailedToken(email, "reset"), second);
        NexusApiException ended = catchThrowableOfType(NexusApiException.class, api::me);
        assertThat(ended.isUnauthenticated()).as("a reset signs every device out").isTrue();

        LoginResponse again = anonymous.login(LoginRequest.android(name, second));
        token.set(again.token);
        api.deleteAccount(second, null);
        NexusApiException gone = catchThrowableOfType(NexusApiException.class,
                () -> anonymous.login(LoginRequest.android(name, second)));
        assertThat(gone.status()).isEqualTo(401);
    }

    private static String mailedToken(String to, String kind) throws InterruptedException {
        Pattern link = Pattern.compile("https?://[^\\s\"<>]+/" + kind + "/([A-Za-z0-9_-]{43})");
        AtomicReference<String> found = new AtomicReference<>();
        Await.until(kind + " mail", Duration.ofSeconds(10), () -> {
            try (Stream<Path> files = Files.list(Path.of(DATA_DIR, "outbox"))) {
                List<Path> mails = files.toList();
                for (Path file : mails) {
                    String mail = Files.readString(file, StandardCharsets.ISO_8859_1)
                            .replaceAll("=\r?\n", "").replace("=3D", "="); // quoted-printable
                    if (!mail.contains("To: " + to)) continue;
                    Matcher m = link.matcher(mail);
                    if (m.find()) found.set(m.group(1));
                }
            } catch (IOException e) {
                return false; // no outbox yet, or a file still being written
            }
            return found.get() != null;
        });
        return found.get();
    }
}
