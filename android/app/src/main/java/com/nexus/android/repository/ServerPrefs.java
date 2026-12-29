package com.nexus.android.repository;

import android.content.SharedPreferences;
import com.nexus.core.ServerConfig;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * Remembers the last hub address (SRS §8.2 manual configuration) and, per hub and account, the
 * chosen network and who is to approve a pending request. Ids and usernames only: never a code, a
 * password or a token.
 */
public final class ServerPrefs {
    private static final String HOST = "host";
    private static final String PORT = "port";
    private static final String SECURE = "secure";

    private final SharedPreferences prefs;

    public ServerPrefs(SharedPreferences prefs) {
        this.prefs = prefs;
    }

    /** The saved hub, or null if none (or the saved value is no longer valid). */
    public ServerConfig load() {
        String host = prefs.getString(HOST, null);
        int port = prefs.getInt(PORT, 0);
        if (host == null) return null;
        try {
            return ServerConfig.of(prefs.getBoolean(SECURE, false), host, port);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    public void save(ServerConfig config) {
        prefs.edit().putString(HOST, config.host()).putInt(PORT, config.port()).putBoolean(SECURE, config.isSecure()).apply();
    }

    private static final String NETWORK = "network:";
    private static final String ADMINS = "admins:";

    private static String account(String hubKey, String userId) {
        return hubKey + "|" + userId;
    }

    String selectedNetwork(String hubKey, String userId) {
        return prefs.getString(NETWORK + account(hubKey, userId), null);
    }

    void selectNetwork(String hubKey, String userId, String networkId) {
        prefs.edit().putString(NETWORK + account(hubKey, userId), networkId).apply();
    }

    /** The admins named by the join preview, for "Waiting for … to approve you". */
    List<String> pendingAdmins(String hubKey, String userId, String networkId) {
        String stored = prefs.getString(ADMINS + account(hubKey, userId) + "|" + networkId, null);
        return stored == null || stored.isEmpty() ? new ArrayList<>() : new ArrayList<>(List.of(stored.split("\n")));
    }

    void setPendingAdmins(String hubKey, String userId, String networkId, List<String> admins) {
        prefs.edit().putString(ADMINS + account(hubKey, userId) + "|" + networkId, String.join("\n", admins)).apply();
    }

    /** Forgets everything stored about networks this account is no longer in. */
    void retainNetworks(String hubKey, String userId, Set<String> memberOf) {
        String account = account(hubKey, userId);
        Set<String> drop = new LinkedHashSet<>();
        String chosen = prefs.getString(NETWORK + account, null);
        if (chosen != null && !memberOf.contains(chosen)) drop.add(NETWORK + account);
        String prefix = ADMINS + account + "|";
        for (String key : new HashSet<>(prefs.getAll().keySet())) {
            if (key.startsWith(prefix) && !memberOf.contains(key.substring(prefix.length()))) drop.add(key);
        }
        if (drop.isEmpty()) return;
        SharedPreferences.Editor edit = prefs.edit();
        for (String key : drop) edit.remove(key);
        edit.apply();
    }
}
