package com.nexus.core.present;

import java.util.Set;

/**
 * Who may see activity on a network (contract 2.4.0). The hub decides what it sends; the app only
 * uses the answer to hide what must not be shown. An empty answer or a missing field shows nothing
 * new to hide: the hub still refuses what it must.
 */
public final class ActivityAccessRules {
    private ActivityAccessRules() {}

    /**
     * Whether activity may be shown on the selected network. {@code selected} is null when the
     * account is in no network or the hub has none: then nothing is hidden.
     */
    public static boolean allowed(String selected, Set<String> hiddenNetworks) {
        return selected == null || hiddenNetworks == null || !hiddenNetworks.contains(selected);
    }
}
