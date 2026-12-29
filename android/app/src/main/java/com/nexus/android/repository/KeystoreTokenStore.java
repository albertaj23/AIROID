package com.nexus.android.repository;

import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Token storage encrypted with AES-256-GCM. The key lives in the Android Keystore (non-exportable);
 * SharedPreferences hold only {@code base64(iv):base64(ciphertext+tag)}, one entry per hub under
 * {@code token@<scheme://host:port>}. The hub key is also bound to the ciphertext as GCM associated
 * data, so an entry copied to another hub's slot fails to decrypt. A token that fails to decrypt
 * (key invalidated, data tampered, wrong slot) is treated as absent: the user signs in again.
 */
public final class KeystoreTokenStore implements TokenStore {
    /** Supplies the AES key; the Android Keystore in production, a software key in unit tests. */
    public interface KeyProvider {
        SecretKey key() throws GeneralSecurityException;
    }

    /** The pre-AND-003 single-token entry, migrated by {@link #migrateLegacy(String)}. */
    static final String PREF_LEGACY_TOKEN = "token";
    static final String PREF_PREFIX = "token@";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int TAG_BITS = 128;
    private static final String KEY_ALIAS = "nexus_session_token";

    private final SharedPreferences prefs;
    private final KeyProvider keys;

    public KeystoreTokenStore(SharedPreferences prefs, KeyProvider keys) {
        this.prefs = prefs;
        this.keys = keys;
    }

    /** The production key: created on first use in the AndroidKeyStore provider. */
    public static KeyProvider androidKeystore() {
        return () -> {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            try {
                ks.load(null);
            } catch (java.io.IOException e) {
                throw new GeneralSecurityException(e);
            }
            KeyStore.Entry entry = ks.getEntry(KEY_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            gen.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build());
            return gen.generateKey();
        };
    }

    static String prefKey(String hubKey) {
        return PREF_PREFIX + hubKey;
    }

    @Override
    public String load(String hubKey) {
        if (hubKey == null) return null;
        return decrypt(prefs.getString(prefKey(hubKey), null), hubKey);
    }

    @Override
    public void save(String hubKey, String token) {
        String value = encrypt(token, hubKey);
        if (value == null) {
            // Never fall back to plaintext: the session simply is not remembered across restarts.
            prefs.edit().remove(prefKey(hubKey)).apply();
        } else {
            prefs.edit().putString(prefKey(hubKey), value).apply();
        }
    }

    @Override
    public void clear(String hubKey) {
        prefs.edit().remove(prefKey(hubKey)).apply();
    }

    @Override
    public void migrateLegacy(String currentHubKey) {
        String legacy = prefs.getString(PREF_LEGACY_TOKEN, null);
        if (legacy == null) return;
        String token = currentHubKey == null ? null : decrypt(legacy, null);
        SharedPreferences.Editor edit = prefs.edit().remove(PREF_LEGACY_TOKEN);
        if (token != null && !prefs.contains(prefKey(currentHubKey))) {
            String value = encrypt(token, currentHubKey);
            if (value != null) edit.putString(prefKey(currentHubKey), value);
        }
        edit.apply();
    }

    private String decrypt(String stored, String hubKey) {
        if (stored == null) return null;
        int sep = stored.indexOf(':');
        if (sep <= 0) return null;
        try {
            byte[] iv = Base64.getDecoder().decode(stored.substring(0, sep));
            byte[] data = Base64.getDecoder().decode(stored.substring(sep + 1));
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, keys.key(), new GCMParameterSpec(TAG_BITS, iv));
            if (hubKey != null) cipher.updateAAD(hubKey.getBytes(StandardCharsets.UTF_8));
            return new String(cipher.doFinal(data), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            return null;
        }
    }

    private String encrypt(String token, String hubKey) {
        try {
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, keys.key()); // the provider picks a fresh random IV
            cipher.updateAAD(hubKey.getBytes(StandardCharsets.UTF_8));
            byte[] data = cipher.doFinal(token.getBytes(StandardCharsets.UTF_8));
            return Base64.getEncoder().encodeToString(cipher.getIV()) + ":" + Base64.getEncoder().encodeToString(data);
        } catch (GeneralSecurityException e) {
            return null;
        }
    }
}
