package com.nexus.android.system;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.List;

/**
 * {@link HubScanner.Browser} over {@link NsdManager} ({@code _nexus._tcp}), the matching
 * {@link HubScanner.Lock} over a Wi-Fi {@link WifiManager.MulticastLock}, and the phone's own IPv4
 * subnets. Services are resolved one at a time (older NsdManager versions reject concurrent
 * resolves). Not unit-tested: Robolectric has no NSD; the scan logic it plugs into is
 * ({@code HubScannerTest}).
 */
public final class AndroidHubBrowser implements HubScanner.Browser {
    private final NsdManager nsd;
    private final Deque<NsdServiceInfo> toResolve = new ArrayDeque<>();
    private HubScanner.Found found;
    private NsdManager.DiscoveryListener listener;
    private boolean resolving;

    public AndroidHubBrowser(Context context) {
        this.nsd = context.getApplicationContext().getSystemService(NsdManager.class);
    }

    /** The Wi-Fi multicast lock, held by the scanner only while a scan runs. */
    public static HubScanner.Lock multicastLock(Context context) {
        WifiManager wifi = context.getApplicationContext().getSystemService(WifiManager.class);
        WifiManager.MulticastLock lock = wifi == null ? null : wifi.createMulticastLock("nexus-hub-scan");
        if (lock != null) lock.setReferenceCounted(false);
        return new HubScanner.Lock() {
            @Override
            public void acquire() {
                if (lock != null) lock.acquire();
            }

            @Override
            public void release() {
                if (lock != null && lock.isHeld()) lock.release();
            }
        };
    }

    /**
     * IPv4 subnets of every up, non-loopback interface. Read from the kernel rather than
     * ConnectivityManager, so the tether interface of a hotspot the phone hosts is included.
     */
    public static List<HubScanner.Subnet> localSubnets() {
        List<HubScanner.Subnet> out = new ArrayList<>();
        try {
            for (NetworkInterface nif : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!nif.isUp() || nif.isLoopback()) continue;
                for (InterfaceAddress a : nif.getInterfaceAddresses()) {
                    if (a.getAddress() instanceof Inet4Address) {
                        out.add(new HubScanner.Subnet(a.getAddress().getHostAddress(), a.getNetworkPrefixLength()));
                    }
                }
            }
        } catch (SocketException | NullPointerException | IllegalArgumentException e) {
            // No interface list: addresses keep the order the hub advertised them in.
        }
        return out;
    }

    @Override
    public synchronized void start(HubScanner.Found sink) {
        if (nsd == null) throw new IllegalStateException("NSD unavailable");
        found = sink;
        toResolve.clear();
        resolving = false;
        listener = new NsdManager.DiscoveryListener() {
            @Override
            public void onStartDiscoveryFailed(String serviceType, int errorCode) {}

            @Override
            public void onStopDiscoveryFailed(String serviceType, int errorCode) {}

            @Override
            public void onDiscoveryStarted(String serviceType) {}

            @Override
            public void onDiscoveryStopped(String serviceType) {}

            @Override
            public void onServiceFound(NsdServiceInfo info) {
                enqueue(info);
            }

            @Override
            public void onServiceLost(NsdServiceInfo info) {}
        };
        nsd.discoverServices(HubScanner.SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener);
    }

    @Override
    public synchronized void stop() {
        NsdManager.DiscoveryListener l = listener;
        listener = null;
        found = null;
        toResolve.clear();
        if (l != null) {
            try {
                nsd.stopServiceDiscovery(l);
            } catch (IllegalArgumentException ignored) {
                // Discovery never started.
            }
        }
    }

    private synchronized void enqueue(NsdServiceInfo info) {
        if (listener == null) return;
        toResolve.add(info);
        resolveNext();
    }

    @SuppressWarnings("deprecation") // resolveService/getHost: the replacements need API 34; minSdk is 26
    private synchronized void resolveNext() {
        if (resolving || listener == null || toResolve.isEmpty()) return;
        resolving = true;
        nsd.resolveService(toResolve.poll(), new NsdManager.ResolveListener() {
            @Override
            public void onResolveFailed(NsdServiceInfo info, int errorCode) {
                done();
            }

            @Override
            public void onServiceResolved(NsdServiceInfo info) {
                HubScanner.Found sink;
                synchronized (AndroidHubBrowser.this) {
                    sink = found;
                }
                List<InetAddress> addresses = new ArrayList<>();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    addresses.addAll(info.getHostAddresses()); // every advertised address
                } else if (info.getHost() != null) {
                    addresses.add(info.getHost());
                }
                List<String> hosts = new ArrayList<>();
                for (InetAddress a : addresses) {
                    String text = a.getHostAddress();
                    if (text != null && text.indexOf('%') < 0) hosts.add(text);
                }
                if (sink != null && !hosts.isEmpty()) sink.onFound(info.getServiceName(), hosts, info.getPort());
                done();
            }
        });
    }

    private synchronized void done() {
        resolving = false;
        resolveNext();
    }
}
