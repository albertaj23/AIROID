package com.nexus.android.ui.network;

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
import com.nexus.core.dto.JoinPreview;
import java.util.concurrent.Executor;

/**
 * Join with a code: one preview per submit (tries are limited), then confirm. The code itself is
 * never held here: it stays in the field, so rotation or process death drops it.
 */
public final class JoinViewModel extends ViewModel {
    private final NexusRepository repository;
    private final Executor io;
    private final MutableLiveData<JoinPreview> preview = new MutableLiveData<>();
    private final MutableLiveData<Boolean> busy = new MutableLiveData<>(false);
    private final MutableLiveData<UiText> error = new MutableLiveData<>();
    private final MutableLiveData<OneShot<Boolean>> joined = new MutableLiveData<>();
    /** Bumped by {@link #reset()}: a preview for text that is gone must not appear. */
    private volatile int generation;
    private boolean working;

    public JoinViewModel(NexusRepository repository, Executor io) {
        this.repository = repository;
        this.io = io;
    }

    public LiveData<JoinPreview> preview() {
        return preview;
    }

    public LiveData<Boolean> busy() {
        return busy;
    }

    public LiveData<UiText> error() {
        return error;
    }

    public LiveData<OneShot<Boolean>> joined() {
        return joined;
    }

    /** The typed code changed or is gone: what was previewed no longer applies. */
    public void reset() {
        generation++;
        preview.setValue(null);
        error.setValue(null);
    }

    public void preview(String code) {
        if (!start(code)) return;
        int asked = generation;
        io.execute(() -> {
            try {
                JoinPreview p = repository.previewJoinCode(code);
                if (asked == generation) Live.set(preview, p);
            } catch (NexusException e) {
                if (asked == generation) Live.set(error, Errors.of(e));
            } finally {
                done();
            }
        });
    }

    public void join(String code) {
        JoinPreview previewed = preview.getValue();
        if (previewed == null || !start(code)) return;
        io.execute(() -> {
            try {
                repository.joinNetwork(code, previewed.admins);
                Live.set(joined, new OneShot<>(true));
            } catch (NexusException e) {
                Live.set(error, Errors.of(e));
            } finally {
                done();
            }
        });
    }

    private boolean start(String code) {
        synchronized (this) {
            if (working) return false;
            if (code == null || code.trim().isEmpty()) {
                error.setValue(UiText.res(R.string.join_missing));
                return false;
            }
            working = true;
        }
        busy.setValue(true);
        error.setValue(null);
        return true;
    }

    private void done() {
        synchronized (this) {
            working = false;
        }
        Live.set(busy, false);
    }
}
