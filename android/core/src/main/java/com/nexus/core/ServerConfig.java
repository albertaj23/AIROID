package com.nexus.core;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Locale;
import java.util.Objects;
import java.util.regex.Pattern;

/**
 * A manually entered hub address (SRS §8.2: dynamic IPs, manual configuration). Immutable and
 * validated on construction. An {@code https://} hub uses HTTPS/WSS. Plain HTTP/WS (ADR-0006) is
 * allowed only to a hub at home: a private or loopback address or a {@code .local} name. Android's
 * network config cannot express address ranges, so the rule is here, where every hub is made.
 *
 * <p>Accepted hosts: an IPv4 literal ({@code 192.168.1.20}), a hostname ({@code nexus.local}), or
 * an IPv6 literal, with or without brackets ({@code [fe80::1]} / {@code fe80::1}); IPv6 is always
 * stored and rendered in brackets.
 */
public final class ServerConfig {
    public static final int DEFAULT_PORT = 3000;
    public static final int HTTPS_PORT = 443;

    private static final String NOT_HOME =
            "This address needs https://. Without it, the app only connects to a hub on your home network.";

    private static final Pattern IPV4_SHAPE = Pattern.compile("^[0-9]{1,3}(\\.[0-9]{1,3}){3}$");
    private static final Pattern HOST_LABEL = Pattern.compile("^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$");
    private static final Pattern IPV6_CHARS = Pattern.compile("^[0-9A-Fa-f:.]+$");

    private final boolean secure;
    private final String host;
    private final int port;

    private ServerConfig(boolean secure, String host, int port) {
        this.secure = secure;
        this.host = host;
        this.port = port;
    }

    /**
     * Validates and normalizes a host and port.
     *
     * @throws IllegalArgumentException with a user-presentable message when either is invalid
     */
    public static ServerConfig of(String host, int port) {
        return of(false, host, port);
    }

    /** Like {@link #of(String, int)}; {@code secure} selects https/wss instead of http/ws. */
    public static ServerConfig of(boolean secure, String host, int port) {
        String h = normalizeHost(host);
        String hostError = hostError(h);
        if (hostError != null) throw new IllegalArgumentException(hostError);
        String portError = portError(port);
        if (portError != null) throw new IllegalArgumentException(portError);
        if (!secure && !isHomeHost(h)) throw new IllegalArgumentException(NOT_HOME);
        return new ServerConfig(secure, h, port);
    }

    /**
     * Parses the setup form: a host (optionally prefixed {@code http://} or {@code https://}) and a
     * port typed by the user, then validates like {@link #of(boolean, String, int)}.
     */
    public static ServerConfig parse(String host, String port) {
        String h = host == null ? "" : host.trim();
        boolean secure = false;
        String lower = h.toLowerCase(Locale.ROOT);
        if (lower.startsWith("https://")) {
            secure = true;
            h = h.substring(8);
        } else if (lower.startsWith("http://")) {
            h = h.substring(7);
        } else if (h.contains("://")) {
            throw new IllegalArgumentException("Only http:// and https:// hub addresses are supported");
        }
        if (h.endsWith("/")) h = h.substring(0, h.length() - 1);
        String typed = port == null ? "" : port.trim();
        if (secure && typed.isEmpty()) return of(true, h, HTTPS_PORT);
        try {
            return of(secure, h, Integer.parseInt(typed));
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("Port must be a number between 1 and 65535");
        }
    }

    /** Null when the host is valid, otherwise a short reason (for form hints). */
    public static String hostError(String rawHost) {
        String h = normalizeHost(rawHost);
        if (h.isEmpty()) return "Host is required";
        if (h.startsWith("[")) {
            return h.length() > 2 && h.endsWith("]") && isIpv6(h.substring(1, h.length() - 1)) ? null : "Invalid IPv6 address";
        }
        if (IPV4_SHAPE.matcher(h).matches()) return isIpv4(h) ? null : "Invalid IPv4 address";
        return isHostname(h) ? null : "Invalid host name";
    }

    /** Null when the port is valid, otherwise a short reason. */
    public static String portError(int port) {
        return port >= 1 && port <= 65535 ? null : "Port must be between 1 and 65535";
    }

    /**
     * Whether a host may be reached without encryption: {@code localhost}, a {@code .local} name, or
     * a loopback, private or link-local address. Anything that would need a name lookup to judge is
     * not.
     */
    public static boolean isHomeHost(String host) {
        String h = normalizeHost(host);
        if (h.startsWith("[")) {
            if (h.length() < 3 || !h.endsWith("]") || !isIpv6(h.substring(1, h.length() - 1))) return false;
            try {
                // A literal, so nothing is looked up. An IPv4-mapped one comes back as four bytes.
                byte[] a = InetAddress.getByName(h.substring(1, h.length() - 1)).getAddress();
                if (a.length == 4) return isHomeIpv4(a[0] & 0xff, a[1] & 0xff);
                boolean loopback = a[15] == 1;
                for (int i = 0; i < 15; i++) loopback &= a[i] == 0;
                boolean linkLocal = (a[0] & 0xff) == 0xfe && (a[1] & 0xc0) == 0x80;
                boolean uniqueLocal = (a[0] & 0xfe) == 0xfc;
                return loopback || linkLocal || uniqueLocal;
            } catch (UnknownHostException e) {
                return false;
            }
        }
        if (IPV4_SHAPE.matcher(h).matches()) {
            if (!isIpv4(h)) return false;
            String[] parts = h.split("\\.");
            return isHomeIpv4(Integer.parseInt(parts[0]), Integer.parseInt(parts[1]));
        }
        if (h.endsWith(".")) h = h.substring(0, h.length() - 1);
        return isHostname(h) && (h.equals("localhost") || h.endsWith(".local"));
    }

    private static boolean isHomeIpv4(int a, int b) {
        return a == 127 || a == 10 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168) || (a == 169 && b == 254);
    }

    /** {@code http://host:port/api/v1/} — the Retrofit base URL (trailing slash required). */
    public String baseUrl() {
        return scheme() + "://" + host + ":" + port + NexusCore.API_PREFIX + "/";
    }

    /** {@code ws://host:port/api/v1/ws} — the realtime endpoint (ADR-0004). */
    public String wsUrl() {
        return (secure ? "wss" : "ws") + "://" + host + ":" + port + NexusCore.API_PREFIX + "/ws";
    }

    /** {@code http} or {@code https}. */
    public String scheme() {
        return secure ? "https" : "http";
    }

    public boolean isSecure() {
        return secure;
    }

    /**
     * The normalised hub identity {@code scheme://host:port} (lower-case host, bracketed IPv6,
     * explicit port). Session tokens are stored and looked up under this key only (AND-003).
     */
    public String hubKey() {
        return scheme() + "://" + host + ":" + port;
    }

    /** Normalized host; IPv6 literals include their brackets. */
    public String host() {
        return host;
    }

    public int port() {
        return port;
    }

    /** {@code host:port} for display ({@code https://host:port} for a secure hub). */
    public String display() {
        if (!secure) return host + ":" + port;
        return "https://" + host + (port == HTTPS_PORT ? "" : ":" + port);
    }

    /** The host as the setup form shows it: prefixed {@code https://} for a secure hub. */
    public String formHost() {
        return (secure ? "https://" : "") + host;
    }

    private static String normalizeHost(String raw) {
        if (raw == null) return "";
        String h = raw.trim();
        // A bare IPv6 literal (two or more colons) gets brackets so URLs stay unambiguous.
        if (!h.startsWith("[") && h.indexOf(':') != h.lastIndexOf(':')) h = "[" + h + "]";
        if (h.startsWith("[") && !h.endsWith("]")) return h; // left invalid; hostError reports it
        return h.toLowerCase(Locale.ROOT);
    }

    private static boolean isIpv4(String h) {
        for (String part : h.split("\\.")) {
            if (part.length() > 1 && part.charAt(0) == '0') return false; // no ambiguous octal forms
            if (Integer.parseInt(part) > 255) return false;
        }
        return true;
    }

    private static boolean isHostname(String h) {
        String name = h.endsWith(".") ? h.substring(0, h.length() - 1) : h;
        if (name.isEmpty() || name.length() > 253) return false;
        String[] labels = name.split("\\.", -1);
        for (String label : labels) if (!HOST_LABEL.matcher(label).matches()) return false;
        // An all-numeric dotted name that is not a valid IPv4 literal is rejected above; a purely
        // numeric last label (e.g. "1.2.3") is not a real TLD either.
        return !labels[labels.length - 1].chars().allMatch(Character::isDigit);
    }

    /** RFC 4291 text form, including "::" compression and an embedded IPv4 tail; no zone ids. */
    static boolean isIpv6(String s) {
        if (s.isEmpty() || !IPV6_CHARS.matcher(s).matches()) return false;
        int dc = s.indexOf("::");
        if (dc >= 0 && s.indexOf("::", dc + 1) >= 0) return false;
        String[] groups = s.split(":", -1);
        int count = 0;
        for (int i = 0; i < groups.length; i++) {
            String g = groups[i];
            boolean last = i == groups.length - 1;
            if (g.isEmpty()) continue; // part of "::" (validated above) or a leading/trailing ':' (checked below)
            if (last && g.contains(".")) {
                if (!IPV4_SHAPE.matcher(g).matches() || !isIpv4(g)) return false;
                count += 2;
            } else {
                if (g.length() > 4 || g.contains(".")) return false;
                count++;
            }
        }
        if (s.startsWith(":") && !s.startsWith("::")) return false;
        if (s.endsWith(":") && !s.endsWith("::")) return false;
        return dc >= 0 ? count < 8 : count == 8;
    }

    @Override
    public boolean equals(Object o) {
        return o instanceof ServerConfig other && other.secure == secure && other.host.equals(host) && other.port == port;
    }

    @Override
    public int hashCode() {
        return Objects.hash(secure, host, port);
    }

    @Override
    public String toString() {
        return display();
    }
}
