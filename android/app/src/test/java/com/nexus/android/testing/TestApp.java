package com.nexus.android.testing;

import androidx.test.core.app.ApplicationProvider;
import com.nexus.android.AppContainer;
import com.nexus.android.NexusApp;

/** Installs a fake repository (and a synchronous executor) into the real Application. */
public final class TestApp {
    private TestApp() {}

    public static FakeRepository install(FakeRepository repo) {
        NexusApp app = ApplicationProvider.getApplicationContext();
        app.setContainer(new AppContainer(repo, Runnable::run));
        return repo;
    }
}
