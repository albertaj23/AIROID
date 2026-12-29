package com.nexus.core.it;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.OutputStream;
import java.math.BigInteger;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.security.interfaces.RSAPublicKey;
import java.util.Arrays;
import java.util.Base64;

/**
 * A local OpenID issuer (the Java twin of {@code backend/tests/helpers/oidc-issuer.ts}): a throwaway
 * RSA key and {@code /jwks} on loopback. The hub fetches the keys on first use, so it may start
 * before this does, with {@code NEXUS_OIDC_TEST_ISSUER=http://127.0.0.1:<port>} and NEXUS_ENV=test.
 */
final class TestIssuer implements AutoCloseable {
    private static final Base64.Encoder B64 = Base64.getUrlEncoder().withoutPadding();

    private final KeyPair keys;
    private final HttpServer server;
    private final String url;

    TestIssuer(int port) throws IOException, GeneralSecurityException {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        keys = generator.generateKeyPair();
        server = HttpServer.create(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), port), 0);
        url = "http://127.0.0.1:" + server.getAddress().getPort();
        RSAPublicKey pub = (RSAPublicKey) keys.getPublic();
        byte[] jwks = ("{\"keys\":[{\"kty\":\"RSA\",\"kid\":\"it\",\"alg\":\"RS256\",\"use\":\"sig\",\"n\":\""
                + unsigned(pub.getModulus()) + "\",\"e\":\"" + unsigned(pub.getPublicExponent()) + "\"}]}")
                .getBytes(StandardCharsets.UTF_8);
        server.createContext("/jwks", exchange -> {
            exchange.getResponseHeaders().set("content-type", "application/json");
            exchange.getResponseHeaders().set("cache-control", "no-store"); // a new key per test run
            exchange.sendResponseHeaders(200, jwks.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(jwks);
            }
        });
        server.start();
    }

    private static String unsigned(BigInteger n) {
        byte[] b = n.toByteArray();
        if (b.length > 1 && b[0] == 0) b = Arrays.copyOfRange(b, 1, b.length);
        return B64.encodeToString(b);
    }

    /** A signed ID token with a verified email. */
    String idToken(String audience, String sub, String email) throws GeneralSecurityException {
        long now = System.currentTimeMillis() / 1000;
        String header = "{\"alg\":\"RS256\",\"kid\":\"it\"}";
        String claims = "{\"iss\":\"" + url + "\",\"aud\":\"" + audience + "\",\"sub\":\"" + sub + "\",\"email\":\"" + email
                + "\",\"email_verified\":true,\"iat\":" + now + ",\"exp\":" + (now + 600) + "}";
        String body = B64.encodeToString(header.getBytes(StandardCharsets.UTF_8)) + "."
                + B64.encodeToString(claims.getBytes(StandardCharsets.UTF_8));
        Signature signer = Signature.getInstance("SHA256withRSA");
        signer.initSign(keys.getPrivate());
        signer.update(body.getBytes(StandardCharsets.US_ASCII));
        return body + "." + B64.encodeToString(signer.sign());
    }

    @Override
    public void close() {
        server.stop(0);
    }
}
