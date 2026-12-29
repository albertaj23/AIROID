package com.nexus.android.system;

import android.net.ConnectivityManager;
import android.net.Network;
import androidx.annotation.NonNull;
import com.nexus.android.repository.NexusRepository;
import java.util.function.Supplier;

/**
 * Default-network changes (SRS §8.2: Wi-Fi changes, hotspot, reconnection) → the realtime client,
 * as hints only: a new network reconnects at once instead of waiting out the backoff (ADR-0004);
 * a lost default network only probes the connection. With the phone hosting the hotspot and mobile
 * data off there is no default network at all, yet the hub is reachable, so nothing parks on it.
 */
public final class NetworkMonitor extends ConnectivityManager.NetworkCallback {
    private final Supplier<NexusRepository> repository;

    public NetworkMonitor(Supplier<NexusRepository> repository) {
        this.repository = repository;
    }

    public void register(ConnectivityManager cm) {
        cm.registerDefaultNetworkCallback(this);
    }

    @Override
    public void onAvailable(@NonNull Network network) {
        repository.get().networkAvailable();
    }

    @Override
    public void onLost(@NonNull Network network) {
        repository.get().networkLost();
    }
}
