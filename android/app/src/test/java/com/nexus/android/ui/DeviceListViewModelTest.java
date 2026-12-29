package com.nexus.android.ui;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.nexus.android.R;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.testing.TestData;
import com.nexus.android.ui.devices.DeviceListViewModel;
import com.nexus.core.ConnectionState;
import com.nexus.core.ConnectivityException;
import com.nexus.core.present.DevicePresenter;
import java.io.IOException;
import java.util.List;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class DeviceListViewModelTest {
    private final Context ctx = ApplicationProvider.getApplicationContext();
    private FakeRepository repo;
    private DeviceListViewModel vm;

    @Before
    public void setUp() {
        repo = FakeRepository.withDevices();
        vm = new DeviceListViewModel(repo, Runnable::run);
        vm.rows().observeForever(r -> {});
        vm.groups().observeForever(g -> {});
        vm.banner().observeForever(b -> {});
    }

    @Test
    public void FR_UI_07_connectionBannerStates() {
        repo.connection.setValue(ConnectionState.ONLINE);
        assertFalse(vm.banner().getValue().visible);
        repo.connection.setValue(ConnectionState.CONNECTING);
        assertBanner(R.string.banner_connecting, false);
        repo.connection.setValue(ConnectionState.RECONNECTING);
        assertBanner(R.string.banner_reconnecting, false);
        repo.connection.setValue(ConnectionState.OFFLINE);
        assertBanner(R.string.banner_offline, false);
        repo.connection.setValue(ConnectionState.UNAUTHENTICATED);
        assertBanner(R.string.banner_unauthenticated, true);
        repo.connection.setValue(ConnectionState.ONLINE);
        assertFalse(vm.banner().getValue().visible);
    }

    private void assertBanner(int text, boolean error) {
        ConnectionBanner b = vm.banner().getValue();
        assertTrue(b.visible);
        assertEquals(ctx.getString(text), ctx.getString(b.text));
        assertEquals(error, b.error);
    }

    @Test
    public void FR_UI_03_devicesGroupedByCategoryAndFilteredByGroup() {
        List<DevicePresenter.Row> rows = vm.rows().getValue();
        assertEquals(4, rows.size());
        assertEquals("light", rows.get(0).header);
        assertEquals("sensor", rows.get(2).header);
        assertEquals(1, vm.groups().getValue().size());
        vm.setGroupFilter(TestData.GROUP);
        assertEquals(2, vm.rows().getValue().size());
        assertEquals(TestData.LIGHT, vm.rows().getValue().get(1).device.id);
        repo.store.applyGroupChange(TestData.GROUP, null, true); // the group disappears: back to all
        assertEquals(4, vm.rows().getValue().size());
    }

    @Test
    public void FR_UI_06_listFollowsTheStore() {
        repo.store.removeDevice(TestData.SENSOR);
        assertEquals(2, vm.rows().getValue().size());
    }

    @Test
    public void FR_RT_04_pullToRefreshFetchesSnapshotAndReportsErrors() {
        vm.error().observeForever(e -> {});
        vm.refresh();
        assertTrue(repo.calls.contains("refresh"));
        assertFalse(vm.refreshing().getValue());
        repo.failNext = new ConnectivityException(new IOException("down"));
        vm.refresh();
        assertEquals(ctx.getString(R.string.error_unreachable), vm.error().getValue().take().resolve(ctx));
        assertFalse(vm.refreshing().getValue());
    }

    @Test
    public void FR_AUTH_04_logoutClearsSession() {
        vm.logout();
        assertTrue(repo.calls.contains("logout"));
        assertEquals(Boolean.TRUE, vm.loggedOut().getValue().take());
    }
}
