package com.nexus.core;

import java.net.URI;
import java.net.URISyntaxException;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * A join, password-reset or email-confirmation link (ADR-0014, ADR-0019): the emailed
 * {@code http(s)://hub/join/<token>}, {@code /reset/<token>} and {@code /verify/<token>}, or {@code nexus://join?token=…} / {@code nexus://reset?token=…} with an
 * optional {@code url=} naming the hub. Parsing sends nothing anywhere.
 */
public final class AccountUrl {
    public enum Kind { JOIN, RESET, VERIFY }

    /** The contract's AccountToken. */
    private static final Pattern TOKEN = Pattern.compile("^[A-Za-z0-9_-]{20,128}$");
    private static final String INVALID = "Not a Nexus invitation or reset link";

    private final Kind kind;
    private final String token;
    private final ServerConfig hub;

    private AccountUrl(Kind kind, String token, ServerConfig hub) {
        this.kind = kind;
        this.token = token;
        this.hub = hub;
    }

    public Kind kind() {
        return kind;
    }

    /** The single-use secret; send it in request bodies only, and never log it. */
    public String token() {
        return token;
    }

    /** The hub the link names, or null for a {@code nexus://} link without one. */
    public ServerConfig hub() {
        return hub;
    }

    /** @throws IllegalArgumentException with a user-presentable reason */
    public static AccountUrl parse(String link) {
        if (link == null) throw new IllegalArgumentException(INVALID);
        URI uri;
        try {
            uri = new URI(link.trim());
        } catch (URISyntaxException e) {
            throw new IllegalArgumentException(INVALID);
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (scheme.equals(HubLink.SCHEME)) return parseAppLink(uri);
        if (!scheme.equals("http") && !scheme.equals("https")) throw new IllegalArgumentException(INVALID);
        if (uri.getRawUserInfo() != null || uri.getHost() == null) throw new IllegalArgumentException(INVALID);
        String[] parts = uri.getRawPath() == null ? new String[0] : uri.getRawPath().split("/", -1);
        if (parts.length != 3 || !parts[0].isEmpty()) throw new IllegalArgumentException(INVALID);
        int port = uri.getPort() >= 0 ? uri.getPort() : scheme.equals("https") ? 443 : 80;
        ServerConfig hub = ServerConfig.of(scheme.equals("https"), uri.getHost(), port);
        return new AccountUrl(kindOf(parts[1]), tokenOf(parts[2]), hub);
    }

    private static AccountUrl parseAppLink(URI uri) {
        Kind kind = kindOf(uri.getHost());
        // Confirmation links are web addresses only; the app never had a nexus:// form of them.
        if (kind == Kind.VERIFY) throw new IllegalArgumentException(INVALID);
        String token = null;
        String url = null;
        String query = uri.getRawQuery();
        if (query != null) {
            for (String pair : query.split("&")) {
                int eq = pair.indexOf('=');
                if (eq < 0) continue;
                String key = pair.substring(0, eq);
                if (!key.equals("token") && !key.equals("url")) continue;
                String value;
                try {
                    value = URLDecoder.decode(pair.substring(eq + 1), StandardCharsets.UTF_8);
                } catch (IllegalArgumentException e) {
                    throw new IllegalArgumentException(INVALID);
                }
                if (key.equals("token")) {
                    if (token != null) throw new IllegalArgumentException(INVALID);
                    token = value;
                } else {
                    if (url != null) throw new IllegalArgumentException(INVALID);
                    url = value;
                }
            }
        }
        return new AccountUrl(kind, tokenOf(token), url == null ? null : HubLink.parseHubUrl(url));
    }

    private static Kind kindOf(String word) {
        if ("join".equalsIgnoreCase(word)) return Kind.JOIN;
        if ("reset".equalsIgnoreCase(word)) return Kind.RESET;
        if ("verify".equalsIgnoreCase(word)) return Kind.VERIFY;
        throw new IllegalArgumentException(INVALID);
    }

    private static String tokenOf(String token) {
        if (token == null || !TOKEN.matcher(token).matches()) throw new IllegalArgumentException(INVALID);
        return token;
    }

    /** Never includes the token. */
    @Override
    public String toString() {
        return kind + (hub == null ? "" : " at " + hub.display());
    }
}
