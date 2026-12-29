package com.nexus.android.system;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import com.nexus.core.Scheduler;
import com.nexus.core.ServerConfig;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

/** "Find hubs on this network": timeout, lock discipline and address preference (AND-003). */
public class HubScannerTest {
    private static final class ManualScheduler implements Scheduler {
        final List<Runnable> tasks = new ArrayList<>();
        final List<Long> delays = new ArrayList<>();

        @Override
        public Cancellable schedule(Runnable task, long delayMs) {
            tasks.add(task);
            delays.add(delayMs);
            return () -> tasks.remove(task);
        }

        void fire() {
            for (Runnable r : new ArrayList<>(tasks)) {
                tasks.remove(r);
                r.run();
            }
        }
    }

    private static final class FakeBrowser implements HubScanner.Browser {
        HubScanner.Found sink;
        int stops;
        RuntimeException failStart;

        @Override
        public void start(HubScanner.Found found) {
            if (failStart != null) throw failStart;
            sink = found;
        }

        @Override
        public void stop() {
            stops++;
            sink = null;
        }
    }

    private static final class FakeLock implements HubScanner.Lock {
        int held;
        int acquires;

        @Override
        public void acquire() {
            acquires++;
            held++;
        }

        @Override
        public void release() {
            held--;
        }
    }

    private final ManualScheduler scheduler = new ManualScheduler();
    private final FakeBrowser browser = new FakeBrowser();
    private final FakeLock lock = new FakeLock();
    private final List<HubScanner.Subnet> local = new ArrayList<>();
    private final HubScanner scanner = new HubScanner(browser, lock, scheduler, () -> local);
    private List<HubScanner.Hub> result;

    @Test
    public void FR_DISC_03_scanStopsAfterTheTimeoutAndReleasesTheLock() {
        assertTrue(scanner.scan(h -> result = h));
        assertEquals(1, lock.held);
        assertEquals(List.of(HubScanner.SCAN_TIMEOUT_MS), scheduler.delays);
        assertFalse("one scan at a time", scanner.scan(h -> {}));
        browser.sink.onFound("Nexus on mac", List.of("192.168.1.20"), 3000);
        assertNull("nothing is reported before the timeout", result);

        scheduler.fire();
        assertEquals(1, browser.stops);
        assertEquals("multicast lock released", 0, lock.held);
        assertEquals(1, result.size());
        assertEquals(ServerConfig.of("192.168.1.20", 3000), result.get(0).preferred());
        assertFalse(scanner.isScanning());
    }

    @Test
    public void FR_DISC_03_noHubsReportsAnEmptyListAfterTheTimeout() {
        scanner.scan(h -> result = h);
        scheduler.fire();
        assertTrue(result.isEmpty());
        assertEquals(0, lock.held);
    }

    @Test
    public void FR_DISC_03_aFailedStartStillReleasesTheLockAndReportsNone() {
        browser.failStart = new IllegalStateException("NSD unavailable");
        assertTrue(scanner.scan(h -> result = h));
        assertTrue(result.isEmpty());
        assertEquals(1, lock.acquires);
        assertEquals(0, lock.held);
        assertTrue(scheduler.tasks.isEmpty());
    }

    @Test
    public void FR_DISC_03_cancelStopsWithoutReporting() {
        scanner.scan(h -> result = h);
        scanner.cancel();
        assertEquals(0, lock.held);
        assertEquals(1, browser.stops);
        assertTrue(scheduler.tasks.isEmpty());
        assertNull(result);
        assertTrue("a new scan can start", scanner.scan(h -> result = h));
    }

    @Test
    public void FR_DISC_03_lateAnswersAfterTheScanAreIgnored() {
        scanner.scan(h -> result = h);
        HubScanner.Found sink = browser.sink;
        scheduler.fire();
        sink.onFound("late", List.of("192.168.1.30"), 3000);
        assertTrue(result.isEmpty());
    }

    @Test
    public void FR_DISC_03_addressOnThePhonesSubnetComesFirstVpnAndOthersAreFallbacks() {
        local.add(new HubScanner.Subnet("192.168.43.1", 24)); // the hotspot the phone hosts
        scanner.scan(h -> result = h);
        browser.sink.onFound("Nexus", List.of("10.8.0.2", "fe80::1%en0", "fd00::5", "192.168.43.77", "172.16.5.4"), 3000);
        browser.sink.onFound("Nexus", List.of("192.168.43.77"), 3000); // duplicate answer
        scheduler.fire();
        assertEquals(1, result.size());
        List<String> hosts = new ArrayList<>();
        for (ServerConfig c : result.get(0).addresses) hosts.add(c.host());
        assertEquals(List.of("192.168.43.77", "10.8.0.2", "172.16.5.4", "[fd00::5]"), hosts);
    }

    @Test
    public void FR_DISC_03_withoutAMatchingSubnetTheAdvertisedOrderIsKept() {
        scanner.scan(h -> result = h);
        browser.sink.onFound("A", List.of("10.0.0.9", "192.168.1.20"), 3000);
        browser.sink.onFound("B", List.of("192.168.1.21"), 3001);
        scheduler.fire();
        assertEquals(2, result.size());
        assertEquals("10.0.0.9", result.get(0).preferred().host());
        assertEquals("B", result.get(1).name);
    }
}
