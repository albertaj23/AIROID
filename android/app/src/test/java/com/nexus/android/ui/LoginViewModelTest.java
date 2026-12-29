package com.nexus.android.ui;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.nexus.android.R;
import com.nexus.android.testing.FakeRepository;
import com.nexus.android.ui.login.LoginViewModel;
import com.nexus.core.ConnectivityException;
import com.nexus.core.NexusApiException;
import com.nexus.core.ServerConfig;
import java.io.IOException;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class LoginViewModelTest {
    private final Context ctx = ApplicationProvider.getApplicationContext();
    private FakeRepository repo;
    private LoginViewModel vm;

    @Before
    public void setUp() {
        repo = new FakeRepository();
        repo.server = ServerConfig.of("192.168.1.20", 3000);
        vm = new LoginViewModel(repo, Runnable::run);
    }

    @Test
    public void FR_AUTH_01_loginSuccessStartsRealtimeAndNavigates() {
        vm.login(" admin ", "secret-" + System.nanoTime());
        assertTrue(repo.calls.contains("login admin"));
        assertTrue(repo.calls.contains("startRealtime"));
        assertEquals(Boolean.TRUE, vm.loggedIn().getValue().take());
        assertNull(vm.error().getValue());
        assertFalse(vm.busy().getValue());
        assertEquals("192.168.1.20:3000", vm.serverDisplay());
    }

    @Test
    public void FR_AUTH_01_loginFailureShowsServerMessage() {
        repo.loginError = new NexusApiException(401, "UNAUTHENTICATED", "Invalid username or password", null);
        vm.login("admin", "wrong");
        assertEquals("Invalid username or password", vm.error().getValue().resolve(ctx));
        assertNull(vm.loggedIn().getValue());
        assertFalse(repo.calls.contains("startRealtime"));
        assertFalse(vm.busy().getValue());
    }

    @Test
    public void FR_UI_07_loginUnreachableHubShowsConnectivityHint() {
        repo.loginError = new ConnectivityException(new IOException("refused"));
        vm.login("admin", "pw");
        assertEquals(ctx.getString(R.string.error_unreachable), vm.error().getValue().resolve(ctx));
    }

    @Test
    public void FR_AUTH_01_blankFieldsAreNotSent() {
        vm.login(" ", "");
        assertEquals(ctx.getString(R.string.login_missing), vm.error().getValue().resolve(ctx));
        assertTrue(repo.calls.isEmpty());
    }
}
