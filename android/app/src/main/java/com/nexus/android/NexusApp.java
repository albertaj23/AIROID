package com.nexus.android;

import android.app.Application;
import android.net.ConnectivityManager;
import androidx.annotation.VisibleForTesting;
import com.google.android.material.color.DynamicColors;
import com.nexus.android.system.ForegroundTracker;
import com.nexus.android.system.MainThreadScheduler;
import com.nexus.android.system.NetworkMonitor;

/** Application: builds the {@link AppContainer} lazily and wires lifecycle and network callbacks. */
public class NexusApp extends Application {
    private AppContainer container;

    @Override
    public void onCreate() {
        super.onCreate();
        DynamicColors.applyToActivitiesIfAvailable(this);
        registerActivityLifecycleCallbacks(new ForegroundTracker(() -> container().repository, new MainThreadScheduler()));
        ConnectivityManager cm = getSystemService(ConnectivityManager.class);
        if (cm != null) new NetworkMonitor(() -> container().repository).register(cm);
    }

    public synchronized AppContainer container() {
        if (container == null) container = AppContainer.create(this);
        return container;
    }

    /** Lets tests swap in a fake repository before launching an activity. */
    @VisibleForTesting
    public synchronized void setContainer(AppContainer replacement) {
        container = replacement;
    }
}
