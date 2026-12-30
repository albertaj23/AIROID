package com.nexus.android.system;

import android.app.Activity;
import android.os.CancellationSignal;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;
import com.google.android.libraries.identity.googleid.GetGoogleIdOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

/** {@link GoogleIdTokens} through Android's Credential Manager. */
public final class CredentialManagerGoogle implements GoogleIdTokens {
    @Override
    public void request(Activity activity, String serverClientId, String nonce, Callback callback) {
        GetGoogleIdOption.Builder builder = new GetGoogleIdOption.Builder()
                .setServerClientId(serverClientId)
                .setFilterByAuthorizedAccounts(false);
        if (nonce != null) builder.setNonce(nonce);
        GetGoogleIdOption option = builder.build();
        GetCredentialRequest request = new GetCredentialRequest.Builder().addCredentialOption(option).build();
        CredentialManager.create(activity).getCredentialAsync(activity, request, new CancellationSignal(),
                ContextCompat.getMainExecutor(activity),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse response) {
                        String token = idToken(response.getCredential());
                        if (token == null) callback.onFailure(Failure.FAILED);
                        else callback.onToken(token);
                    }

                    @Override
                    public void onError(@NonNull GetCredentialException e) {
                        callback.onFailure(failureOf(e));
                    }
                });
    }

    static String idToken(Credential credential) {
        if (!(credential instanceof CustomCredential)
                || !GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
            return null;
        }
        try {
            return GoogleIdTokenCredential.createFrom(credential.getData()).getIdToken();
        } catch (RuntimeException e) { // a malformed bundle
            return null;
        }
    }

    static Failure failureOf(GetCredentialException e) {
        if (e instanceof GetCredentialCancellationException) return Failure.CANCELLED;
        if (e instanceof NoCredentialException) return Failure.NO_ACCOUNT;
        return Failure.FAILED;
    }
}
