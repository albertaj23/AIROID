package com.nexus.android.repository;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Base64;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/** The AES-GCM format with a software key (Robolectric has no AndroidKeyStore provider). */
@RunWith(AndroidJUnit4.class)
public class KeystoreTokenStoreTest {
    private static final String HUB_A = "http://192.168.1.20:3000";
    private static final String HUB_B = "http://192.168.1.99:3000";

    private SharedPreferences prefs;
    private SecretKey key;

    @Before
    public void setUp() throws Exception {
        prefs = ApplicationProvider.<Context>getApplicationContext().getSharedPreferences("t", Context.MODE_PRIVATE);
        prefs.edit().clear().commit();
        KeyGenerator gen = KeyGenerator.getInstance("AES");
        gen.init(256);
        key = gen.generateKey();
    }

    private String raw(String hub) {
        return prefs.getString(KeystoreTokenStore.prefKey(hub), null);
    }

    @Test
    public void NFR_SEC_02_tokenIsStoredEncryptedAndRoundTrips() {
        KeystoreTokenStore store = new KeystoreTokenStore(prefs, () -> key);
        String token = "tok-" + UUID.randomUUID();
        store.save(HUB_A, token);
        String raw = raw(HUB_A);
        assertNotNull(raw);
        assertFalse("plaintext must not be stored", raw.contains(token));
        assertEquals(token, store.load(HUB_A));
        store.save(HUB_A, token);
        assertFalse("a fresh IV per save", raw.equals(raw(HUB_A)));
        store.clear(HUB_A);
        assertNull(store.load(HUB_A));
    }

    @Test
    public void NFR_SEC_01_tokensAreScopedPerHub() {
        KeystoreTokenStore store = new KeystoreTokenStore(prefs, () -> key);
        String a = "tok-a-" + UUID.randomUUID();
        store.save(HUB_A, a);
        assertNull("hub B has no token", store.load(HUB_B));
        String b = "tok-b-" + UUID.randomUUID();
        store.save(HUB_B, b);
        assertEquals(a, store.load(HUB_A));
        assertEquals(b, store.load(HUB_B));
        store.clear(HUB_B);
        assertEquals("clearing B leaves A", a, store.load(HUB_A));
        // An entry copied into another hub's slot does not decrypt (the hub key is GCM associated data).
        prefs.edit().putString(KeystoreTokenStore.prefKey(HUB_B), raw(HUB_A)).commit();
        assertNull(store.load(HUB_B));
    }

    @Test
    public void NFR_SEC_02_tamperedOrForeignDataIsTreatedAsLoggedOut() throws Exception {
        KeystoreTokenStore store = new KeystoreTokenStore(prefs, () -> key);
        store.save(HUB_A, "tok-" + UUID.randomUUID());
        String raw = raw(HUB_A);
        int sep = raw.indexOf(':');
        byte[] data = Base64.getDecoder().decode(raw.substring(sep + 1));
        data[0] ^= 1; // flip one ciphertext bit: GCM authentication must fail
        prefs.edit().putString(KeystoreTokenStore.prefKey(HUB_A), raw.substring(0, sep + 1) + Base64.getEncoder().encodeToString(data)).commit();
        assertNull(store.load(HUB_A));
        prefs.edit().putString(KeystoreTokenStore.prefKey(HUB_A), "garbage").commit();
        assertNull(store.load(HUB_A));

        KeyGenerator gen = KeyGenerator.getInstance("AES");
        gen.init(256);
        SecretKey other = gen.generateKey();
        store.save(HUB_A, "tok-" + UUID.randomUUID());
        assertNull("another key cannot decrypt", new KeystoreTokenStore(prefs, () -> other).load(HUB_A));
    }

    @Test
    public void NFR_SEC_02_keystoreFailureNeverStoresPlaintext() {
        KeystoreTokenStore store = new KeystoreTokenStore(prefs, () -> {
            throw new GeneralSecurityException("keystore unavailable");
        });
        store.save(HUB_A, "tok-" + UUID.randomUUID());
        assertNull(raw(HUB_A));
        assertNull(store.load(HUB_A));
    }

    /** The AND-002 single-token format: no associated data, stored under "token". */
    private void writeLegacy(String token) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key);
        byte[] data = cipher.doFinal(token.getBytes(StandardCharsets.UTF_8));
        prefs.edit().putString(KeystoreTokenStore.PREF_LEGACY_TOKEN,
                Base64.getEncoder().encodeToString(cipher.getIV()) + ":" + Base64.getEncoder().encodeToString(data)).commit();
    }

    @Test
    public void NFR_SEC_01_legacySingleTokenMigratesToTheConfiguredHubOnly() throws Exception {
        String legacy = "tok-legacy-" + UUID.randomUUID();
        writeLegacy(legacy);
        KeystoreTokenStore store = new KeystoreTokenStore(prefs, () -> key);
        store.migrateLegacy(HUB_A);
        assertEquals(legacy, store.load(HUB_A));
        assertNull(store.load(HUB_B));
        assertFalse("the legacy entry is removed", prefs.contains(KeystoreTokenStore.PREF_LEGACY_TOKEN));
        store.migrateLegacy(HUB_B); // a second call is a no-op
        assertNull(store.load(HUB_B));
    }

    @Test
    public void NFR_SEC_01_legacyTokenWithoutAConfiguredHubIsDropped() throws Exception {
        writeLegacy("tok-legacy-" + UUID.randomUUID());
        KeystoreTokenStore store = new KeystoreTokenStore(prefs, () -> key);
        store.migrateLegacy(null);
        assertFalse(prefs.contains(KeystoreTokenStore.PREF_LEGACY_TOKEN));
        assertNull(store.load(HUB_A));
    }
}
