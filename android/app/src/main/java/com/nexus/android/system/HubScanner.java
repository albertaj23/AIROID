package com.nexus.android.system;

import com.nexus.core.Scheduler;
import com.nexus.core.ServerConfig;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Supplier;

/**
 * "Find hubs on this network": browses {@code _nexus._tcp} (advertised by the hub in LAN mode,
 * BE-010) for {@link #SCAN_TIMEOUT_MS}, then stops discovery and reports what it found (possibly
 * nothing). The Wi-Fi multicast lock is held only while a scan runs and is always released, also
 * when starting discovery fails. Platform pieces are injected so the timing is unit-tested.
 *
 * <p>An mDNS answer can carry every address of the Mac, VPN and virtual interfaces included. Each
 * hub's addresses are therefore ordered: IPv4 on one of the phone's own subnets first (this includes
 * the hotspot interface the phone hosts), then other IPv4, then the rest; the caller tries them in
 * that order.
 */
public final class HubScanner {
    public static final String SERVICE_TYPE = "_nexus._tcp";
    public static final long SCAN_TIMEOUT_MS = 5_000;

    /** Receives a resolved service; may be called on any thread. */
    public interface Found {
        void onFound(String serviceName, List<String> hosts, int port);
    }

    /** Service discovery (NsdManager in production). */
    public interface Browser {
        void start(Found found);

        void stop();
    }

    /** The Wi-Fi multicast lock (WifiManager.MulticastLock in production). */
    public interface Lock {
        void acquire();

        void release();
    }

    /** Called once per scan, on the scheduler's thread, with the hubs found. */
    public interface Callback {
        void onFinished(List<Hub> hubs);
    }

    /** An IPv4 subnet of one of the phone's interfaces. */
    public static final class Subnet {
        final int address;
        final int prefixLength;

        public Subnet(String ipv4, int prefixLength) {
            Integer a = ipv4(ipv4);
            if (a == null || prefixLength < 0 || prefixLength > 32) throw new IllegalArgumentException("not an IPv4 subnet");
            this.address = a;
            this.prefixLength = prefixLength;
        }

        boolean contains(int ip) {
            if (prefixLength == 0) return true;
            int mask = -1 << (32 - prefixLength);
            return (ip & mask) == (address & mask);
        }
    }

    /** One hub: its advertised name and its addresses, best first. */
    public static final class Hub {
        public final String name;
        public final List<ServerConfig> addresses;

        Hub(String name, List<ServerConfig> addresses) {
            this.name = name;
            this.addresses = Collections.unmodifiableList(addresses);
        }

        public ServerConfig preferred() {
            return addresses.get(0);
        }
    }

    private final Browser browser;
    private final Lock lock;
    private final Scheduler scheduler;
    private final Supplier<List<Subnet>> localSubnets;
    private final Map<String, Set<ServerConfig>> found = new LinkedHashMap<>();
    private boolean running;
    private boolean locked;
    private Callback callback;
    private Scheduler.Cancellable timeout;

    public HubScanner(Browser browser, Lock lock, Scheduler scheduler, Supplier<List<Subnet>> localSubnets) {
        this.browser = browser;
        this.lock = lock;
        this.scheduler = scheduler;
        this.localSubnets = localSubnets;
    }

    /** A scanner that never finds anything (tests and platforms without NSD). */
    public static HubScanner none(Scheduler scheduler) {
        return new HubScanner(new Browser() {
            @Override
            public void start(Found f) {}

            @Override
            public void stop() {}
        }, new Lock() {
            @Override
            public void acquire() {}

            @Override
            public void release() {}
        }, scheduler, List::of);
    }

    /** Starts a scan; false (and nothing happens) when one is already running. */
    public boolean scan(Callback cb) {
        synchronized (this) {
            if (running) return false;
            running = true;
            callback = cb;
            found.clear();
            try {
                lock.acquire();
                locked = true;
                browser.start(this::onFound);
                timeout = scheduler.schedule(() -> finish(true), SCAN_TIMEOUT_MS);
                return true;
            } catch (RuntimeException e) {
                // Discovery could not start (no Wi-Fi, NSD unavailable): report "none found" now.
            }
        }
        finish(true);
        return true;
    }

    /** Stops a running scan without reporting (the screen went away). */
    public void cancel() {
        finish(false);
    }

    public synchronized boolean isScanning() {
        return running;
    }

    private synchronized void onFound(String name, List<String> hosts, int port) {
        if (!running || hosts == null) return;
        Set<ServerConfig> addresses = found.computeIfAbsent(name == null ? "" : name, k -> new LinkedHashSet<>());
        for (String host : hosts) {
            if (host == null) continue;
            try {
                addresses.add(ServerConfig.of(host, port));
            } catch (IllegalArgumentException ignored) {
                // e.g. an IPv6 link-local address with a zone id: not usable as a hub URL.
            }
        }
    }

    private void finish(boolean report) {
        Callback cb;
        Map<String, Set<ServerConfig>> snapshot;
        synchronized (this) {
            if (!running) return;
            running = false;
            if (timeout != null) timeout.cancel();
            timeout = null;
            try {
                browser.stop();
            } catch (RuntimeException ignored) {
                // Already stopped or never started.
            } finally {
                if (locked) {
                    locked = false;
                    lock.release();
                }
            }
            cb = callback;
            callback = null;
            snapshot = new LinkedHashMap<>(found);
        }
        if (!report || cb == null) return;
        List<Subnet> subnets;
        try {
            subnets = localSubnets.get();
        } catch (RuntimeException e) {
            subnets = List.of();
        }
        List<Hub> hubs = new ArrayList<>();
        for (Map.Entry<String, Set<ServerConfig>> e : snapshot.entrySet()) {
            if (e.getValue().isEmpty()) continue;
            hubs.add(new Hub(e.getKey(), order(new ArrayList<>(e.getValue()), subnets)));
        }
        cb.onFinished(hubs);
    }

    /** Same-subnet IPv4 first, then other IPv4, then everything else; stable within each rank. */
    public static List<ServerConfig> order(List<ServerConfig> addresses, List<Subnet> local) {
        List<ServerConfig> out = new ArrayList<>(addresses);
        out.sort((a, b) -> Integer.compare(rank(a, local), rank(b, local)));
        return out;
    }

    private static int rank(ServerConfig c, List<Subnet> local) {
        Integer ip = ipv4(c.host());
        if (ip == null) return 2;
        for (Subnet s : local) if (s.contains(ip)) return 0;
        return 1;
    }

    /** A dotted IPv4 literal as an int, or null (never a DNS lookup). */
    static Integer ipv4(String s) {
        if (s == null) return null;
        String[] parts = s.split("\\.", -1);
        if (parts.length != 4) return null;
        int v = 0;
        for (String p : parts) {
            if (p.isEmpty() || p.length() > 3 || !p.chars().allMatch(Character::isDigit)) return null;
            int n = Integer.parseInt(p);
            if (n > 255) return null;
            v = (v << 8) | n;
        }
        return v;
    }
}
