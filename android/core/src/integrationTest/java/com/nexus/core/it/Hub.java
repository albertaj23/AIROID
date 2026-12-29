package com.nexus.core.it;

import static org.junit.jupiter.api.Assumptions.assumeTrue;

import com.nexus.core.ApiClient;
import com.nexus.core.DeviceStore;
import com.nexus.core.ExecutorScheduler;
import com.nexus.core.HubLink;
import com.nexus.core.NexusException;
import com.nexus.core.RealtimeClient;
import com.nexus.core.ReconnectPolicy;
import com.nexus.core.ServerConfig;
import com.nexus.core.dto.LoginRequest;
import com.nexus.core.dto.LoginResponse;
import java.security.SecureRandom;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;

/**
 * The hub under test, from {@code -PnexusUrl / -PnexusUser / -PnexusPassword} (the password comes
 * through the environment). Every test calls {@link #require()} first, so without a URL the whole
 * suite is skipped with a message instead of failing.
 */
final class Hub {
    static final String URL = System.getProperty("nexus.url", "");
    static final String USER = System.getProperty("nexus.user", "");
    static final String PASSWORD = System.getenv().getOrDefault("NEXUS_IT_PASSWORD", "");
    static final String CROSS_DEVICE = System.getProperty("nexus.crossDevice", "");
    /** The first-run setup code a fresh hub printed (AND-004 AccountsIT), from the environment. */
    static final String SETUP_CODE = System.getenv().getOrDefault("NEXUS_IT_SETUP_CODE", "");

    private Hub() {}

    static void require() {
        assumeTrue(!URL.isBlank(), "nexusUrl not set: run with -PnexusUrl=http://127.0.0.1:<port> -PnexusUser=… -PnexusPassword=…");
        assumeTrue(!USER.isBlank() && !PASSWORD.isBlank(), "nexusUser / nexusPassword not set");
    }

    /** AccountsIT: a URL and the setup code of a fresh hub; no user is needed (it creates them). */
    static void requireFresh() {
        assumeTrue(!URL.isBlank(), "nexusUrl not set: run with -PnexusUrl=http://127.0.0.1:<port> -PnexusSetupCode=<code>");
        assumeTrue(!SETUP_CODE.isBlank(), "nexusSetupCode not set: AccountsIT needs a fresh hub and the code it printed after \"First run\"");
    }

    /** A client of this hub whose token is whatever {@code token} holds (none at first). */
    static ApiClient client(AtomicReference<String> token) {
        return new ApiClient(config(), hub -> token.get(), ApiClient.defaultHttpClient());
    }

    static ServerConfig config() {
        return HubLink.parseHubUrl(URL);
    }

    /** A signed-in client with its own session (POST /auth/login, clientType android). */
    static Session login() throws NexusException {
        AtomicReference<String> token = new AtomicReference<>();
        ApiClient api = new ApiClient(config(), hub -> token.get(), ApiClient.defaultHttpClient());
        LoginResponse r = api.login(LoginRequest.android(USER, PASSWORD));
        token.set(r.token);
        return new Session(api, token);
    }

    static final class Session implements AutoCloseable {
        final ApiClient api;
        final AtomicReference<String> token;
        final DeviceStore store = new DeviceStore();
        private final ExecutorScheduler scheduler = new ExecutorScheduler("it-realtime-timers");
        private final ExecutorService io = Executors.newSingleThreadExecutor();
        private RealtimeClient realtime;

        Session(ApiClient api, AtomicReference<String> token) {
            this.api = api;
            this.token = token;
        }

        /** The production realtime wiring ({@link RealtimeClient#forHub}) on real timers. */
        RealtimeClient realtime() {
            if (realtime == null) {
                SecureRandom random = new SecureRandom();
                realtime = RealtimeClient.forHub(api, store, new ReconnectPolicy(random::nextDouble), scheduler, io);
            }
            return realtime;
        }

        @Override
        public void close() {
            if (realtime != null) realtime.stop();
            try {
                api.logout();
            } catch (NexusException ignored) {
                // Already revoked or hub gone: nothing to clean up.
            }
            scheduler.shutdown();
            io.shutdownNow();
        }
    }
}
