package com.nexus.core.present;

import com.nexus.core.dto.UdpDeviceCredentials;

/**
 * The one line a real device is set up with:
 * {@code nxu1:<deviceId>:<key>:<mode>:<host>:<port>[:<hubId>]} (hubId in relay mode only; an IPv6
 * host is bracketed). It contains the device key: show it once, never store or log it.
 */
public final class ProvisioningString {
    private ProvisioningString() {}

    public static String of(UdpDeviceCredentials c) {
        String host = c.connect.host.indexOf(':') >= 0 && !c.connect.host.startsWith("[")
                ? "[" + c.connect.host + "]" : c.connect.host;
        String s = "nxu1:" + c.device.id + ":" + c.key + ":" + c.connect.mode + ":" + host + ":" + c.connect.port;
        return c.connect.hubId == null || c.connect.hubId.isEmpty() ? s : s + ":" + c.connect.hubId;
    }
}
