package com.nexus.core;

import java.net.URI;
import java.net.URISyntaxException;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * The pairing link {@code nexus://connect?url=<url-encoded http://ip:port>} printed as a QR code by
 * the hub (BE-010) and shown by the web "Connect a phone" panel. It carries a hub URL only: every
 * other query parameter is ignored, so a link can never deliver a token or credentials (AND-003).
 */
public final class HubLink {
    public static final String SCHEME = "nexus";
    public static final String HOST = "connect";

    private HubLink() {}

    /**
     * The hub a pairing link points at.
     *
     * @throws IllegalArgumentException with a user-presentable reason when the link is not a valid
     *     {@code nexus://connect} link with exactly one http(s) {@code url} that has a host and port
     */
    public static ServerConfig parse(String link) {
        if (link == null) throw new IllegalArgumentException("Not a Nexus hub link");
        URI uri;
        try {
            uri = new URI(link.trim());
        } catch (URISyntaxException e) {
            throw new IllegalArgumentException("Not a Nexus hub link");
        }
        if (!SCHEME.equalsIgnoreCase(uri.getScheme()) || !HOST.equalsIgnoreCase(uri.getHost())) {
            throw new IllegalArgumentException("Not a Nexus hub link");
        }
        String url = null;
        String query = uri.getRawQuery();
        if (query != null) {
            for (String pair : query.split("&")) {
                int eq = pair.indexOf('=');
                String key = decode(eq < 0 ? pair : pair.substring(0, eq));
                if (!"url".equals(key)) continue; // only the URL is read; anything else is ignored
                if (url != null) throw new IllegalArgumentException("The link names more than one hub");
                url = eq < 0 ? "" : decode(pair.substring(eq + 1));
            }
        }
        if (url == null || url.isEmpty()) throw new IllegalArgumentException("The link does not contain a hub address");
        return parseHubUrl(url);
    }

    /**
     * A hub base URL {@code http(s)://host:port} (optionally ending in {@code /}). User info, paths,
     * queries and fragments are rejected so nothing but an address is ever taken from a link.
     */
    public static ServerConfig parseHubUrl(String url) {
        URI uri;
        try {
            uri = new URI(url.trim());
        } catch (URISyntaxException e) {
            throw new IllegalArgumentException("Invalid hub address");
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https")) {
            throw new IllegalArgumentException("The hub address must start with http:// or https://");
        }
        if (uri.getRawUserInfo() != null) throw new IllegalArgumentException("The hub address must not contain credentials");
        if (uri.getHost() == null || uri.getHost().isEmpty()) throw new IllegalArgumentException("The hub address has no host");
        int port = uri.getPort() >= 0 ? uri.getPort() : scheme.equals("https") ? ServerConfig.HTTPS_PORT : -1;
        if (port < 0) throw new IllegalArgumentException("The hub address has no port");
        String path = uri.getRawPath();
        if ((path != null && !path.isEmpty() && !path.equals("/")) || uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw new IllegalArgumentException("The hub address must be just http(s)://host:port");
        }
        return ServerConfig.of(scheme.equals("https"), uri.getHost(), port);
    }

    private static String decode(String s) {
        try {
            return URLDecoder.decode(s, StandardCharsets.UTF_8);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("Not a Nexus hub link");
        }
    }
}
