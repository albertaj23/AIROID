package com.nexus.android.ui.account;

import androidx.lifecycle.LiveData;
import androidx.lifecycle.MutableLiveData;
import androidx.lifecycle.ViewModel;
import com.nexus.android.R;
import com.nexus.android.repository.Live;
import com.nexus.android.repository.NexusRepository;
import com.nexus.android.ui.Errors;
import com.nexus.android.ui.OneShot;
import com.nexus.android.ui.UiText;
import com.nexus.core.NexusException;
import java.util.concurrent.Executor;

/** Your own email address (ADR-0019): send the link again, or set another address. */
public final class EmailViewModel extends ViewModel {
    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<OneShot<UiText>> message = new MutableLiveData<>();
    private volatile boolean busy;

    public EmailViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<OneShot<UiText>> message() {
        return message;
    }

    public void resend() {
        run(() -> {
            repository.resendVerification();
            return UiText.res(R.string.email_resent);
        });
    }

    public void change(String email, String currentPassword) {
        String address = email == null ? "" : email.trim();
        if (address.isEmpty() || currentPassword == null || currentPassword.isEmpty()) {
            message.setValue(new OneShot<>(UiText.res(R.string.account_fields_missing)));
            return;
        }
        run(() -> {
            repository.setEmail(address, currentPassword);
            return UiText.res(R.string.email_sent, address);
        });
    }

    private interface Action {
        UiText run() throws NexusException;
    }

    private void run(Action action) {
        if (busy) return;
        busy = true;
        io.execute(() -> {
            try {
                Live.set(message, new OneShot<>(action.run()));
            } catch (NexusException e) {
                Live.set(message, new OneShot<>(Errors.of(e)));
            } finally {
                busy = false;
            }
        });
    }
}
