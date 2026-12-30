package com.nexus.android.ui;

import com.nexus.android.ui.udp.RealDeviceViewModel;
import com.nexus.android.ui.admin.UserGroupsViewModel;
import androidx.annotation.NonNull;
import androidx.lifecycle.ViewModel;
import androidx.lifecycle.ViewModelProvider;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.system.HubScanner;
import com.nexus.android.ui.discovery.DiscoveryViewModel;
import com.nexus.android.ui.history.CommandHistoryViewModel;
import com.nexus.android.ui.account.AccountFormViewModel;
import com.nexus.android.ui.account.AccountViewModel;
import com.nexus.android.ui.account.SignupViewModel;
import com.nexus.android.ui.account.ChooseUsernameViewModel;
import com.nexus.android.ui.account.ForgotPasswordViewModel;
import com.nexus.android.ui.account.EmailViewModel;
import com.nexus.android.ui.network.CreateNetworkViewModel;
import com.nexus.android.ui.network.HubCodesViewModel;
import com.nexus.android.ui.network.JoinViewModel;
import com.nexus.android.ui.network.NetworkViewModel;
import com.nexus.android.ui.add.AddDeviceViewModel;
import com.nexus.android.ui.account.AccountLinkViewModel;
import com.nexus.android.ui.admin.UsersViewModel;
import com.nexus.android.ui.detail.DeviceDetailViewModel;
import com.nexus.android.ui.devices.DeviceListViewModel;
import com.nexus.android.ui.events.EventsViewModel;
import com.nexus.android.ui.groups.GroupsViewModel;
import com.nexus.android.ui.login.LoginViewModel;
import com.nexus.android.ui.setup.ServerSetupViewModel;
import java.util.concurrent.Executor;

/** Creates every ViewModel with the container's repository and I/O executor (manual DI). */
public final class ViewModelFactory implements ViewModelProvider.Factory {
    private final NexusRepository repository;
    private final Executor io;
    private final HubScanner hubScanner;

    public ViewModelFactory(NexusRepository repository, Executor io, HubScanner hubScanner) {
        this.repository = repository;
        this.io = io;
        this.hubScanner = hubScanner;
    }

    @NonNull
    @Override
    @SuppressWarnings("unchecked")
    public <T extends ViewModel> T create(@NonNull Class<T> modelClass) {
        if (modelClass == ServerSetupViewModel.class) return (T) new ServerSetupViewModel(repository, io, hubScanner);
        if (modelClass == LoginViewModel.class) return (T) new LoginViewModel(repository, io);
        if (modelClass == DeviceListViewModel.class) return (T) new DeviceListViewModel(repository, io);
        if (modelClass == DeviceDetailViewModel.class) return (T) new DeviceDetailViewModel(repository, io);
        if (modelClass == AddDeviceViewModel.class) return (T) new AddDeviceViewModel(repository, io);
        if (modelClass == GroupsViewModel.class) return (T) new GroupsViewModel(repository, io);
        if (modelClass == EventsViewModel.class) return (T) new EventsViewModel(repository, io);
        if (modelClass == DiscoveryViewModel.class) return (T) new DiscoveryViewModel(repository, io);
        if (modelClass == CommandHistoryViewModel.class) return (T) new CommandHistoryViewModel(repository, io);
        if (modelClass == AccountFormViewModel.class) return (T) new AccountFormViewModel(repository, io);
        if (modelClass == AccountViewModel.class) return (T) new AccountViewModel(repository, io);
        if (modelClass == UsersViewModel.class) return (T) new UsersViewModel(repository, io);
        if (modelClass == AccountLinkViewModel.class) return (T) new AccountLinkViewModel(repository, io);
        if (modelClass == UserGroupsViewModel.class) return (T) new UserGroupsViewModel(repository, io);
        if (modelClass == RealDeviceViewModel.class) return (T) new RealDeviceViewModel(repository, io);
        if (modelClass == ChooseUsernameViewModel.class) return (T) new ChooseUsernameViewModel(repository, io);
        if (modelClass == ForgotPasswordViewModel.class) return (T) new ForgotPasswordViewModel(repository, io);
        if (modelClass == EmailViewModel.class) return (T) new EmailViewModel(repository, io);
        if (modelClass == SignupViewModel.class) return (T) new SignupViewModel(repository, io);
        if (modelClass == JoinViewModel.class) return (T) new JoinViewModel(repository, io);
        if (modelClass == CreateNetworkViewModel.class) return (T) new CreateNetworkViewModel(repository, io);
        if (modelClass == NetworkViewModel.class) return (T) new NetworkViewModel(repository, io);
        if (modelClass == HubCodesViewModel.class) return (T) new HubCodesViewModel(repository, io);
        throw new IllegalArgumentException("Unknown ViewModel " + modelClass.getName());
    }
}
