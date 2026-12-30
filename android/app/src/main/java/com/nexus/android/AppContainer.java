package com.nexus.android;

import android.content.Context;
import com.nexus.android.repository.DefaultRepository;
import com.nexus.android.repository.KeystoreTokenStore;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.repository.ServerPrefs;
import com.nexus.android.system.AndroidHubBrowser;
import com.nexus.android.system.HubScanner;
import com.nexus.android.system.CredentialManagerGoogle;
import com.nexus.android.system.GoogleIdTokens;
import com.nexus.android.system.MainThreadScheduler;
import com.nexus.android.ui.ViewModelFactory;
import com.nexus.core.ExecutorScheduler;
import com.nexus.core.HubLink;
import com.nexus.core.ServerConfig;
import com.nexus.core.dto.GoogleSignupOffer;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/** Manual dependency injection: one instance per process, owned by {@link NexusApp}. */
public final class AppContainer {
    public final NexusRepository repository;
    /** Runs blocking repository calls for the ViewModels. */
    public final Executor io;
    public final ViewModelFactory viewModels;
    /** "Find hubs on this network" (NSD). */
    public final HubScanner hubScanner;
    /** "Continue with Google" (tests replace it with a fake). */
    public GoogleIdTokens google = new CredentialManagerGoogle();
    /** A join or reset link opened before a hub was configured; sign-in picks it up. Never persisted. */
    public String pendingLink;
    /** The hub this build opens to, or null. */
    public ServerConfig onlineHub;
    /** A Google sign-up waiting for a username. Holds a secret ticket: memory only. */
    public GoogleSignupOffer googleSignup;

    /** A container whose hub scanner finds nothing (tests). */
    public AppContainer(NexusRepository repository, Executor io) {
        this(repository, io, HubScanner.none(new MainThreadScheduler()));
    }

    public AppContainer(NexusRepository repository, Executor io, HubScanner hubScanner) {
        this.repository = repository;
        this.io = io;
        this.hubScanner = hubScanner;
        this.viewModels = new ViewModelFactory(repository, io, hubScanner);
    }

    static AppContainer create(Context context) {
        Context app = context.getApplicationContext();
        ServerConfig onlineHub = BuildConfig.HUB_URL.isEmpty() ? null : HubLink.parseHubUrl(BuildConfig.HUB_URL);
        NexusRepository repo = new DefaultRepository(
                new ServerPrefs(app.getSharedPreferences("nexus_server", Context.MODE_PRIVATE)),
                new KeystoreTokenStore(app.getSharedPreferences("nexus_session", Context.MODE_PRIVATE),
                        KeystoreTokenStore.androidKeystore()),
                new ExecutorScheduler("nexus-realtime-timers"),
                daemonPool("nexus-realtime-io", 1),
                System::currentTimeMillis, // the wall clock, injected here only (sync indicator times)
                onlineHub);
        HubScanner scanner = new HubScanner(new AndroidHubBrowser(app), AndroidHubBrowser.multicastLock(app),
                new MainThreadScheduler(), AndroidHubBrowser::localSubnets);
        AppContainer container = new AppContainer(repo, daemonPool("nexus-io", 3), scanner);
        container.onlineHub = onlineHub;
        return container;
    }

    private static ExecutorService daemonPool(String name, int threads) {
        AtomicInteger n = new AtomicInteger();
        return Executors.newFixedThreadPool(threads, r -> {
            Thread t = new Thread(r, name + "-" + n.incrementAndGet());
            t.setDaemon(true);
            return t;
        });
    }

    public static AppContainer from(Context context) {
        return ((NexusApp) context.getApplicationContext()).container();
    }
}
