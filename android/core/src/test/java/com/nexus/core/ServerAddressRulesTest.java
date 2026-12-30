package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import mockwebserver3.MockResponse;
import mockwebserver3.MockWebServer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** Unencrypted connections stay at home; https goes anywhere. */
class ServerAddressRulesTest {
    @ParameterizedTest
    @ValueSource(strings = {"127.0.0.1", "10.0.0.1", "10.0.2.2", "172.16.0.1", "172.31.255.254", "192.168.1.20", "169.254.1.1",
            "localhost", "LocalHost", "nexus.local", "Nexus.Local.", "::1", "[::1]", "fe80::1", "febf::1", "fc00::1", "fd12:3456::1",
            "::ffff:192.168.1.20"})
    @DisplayName("[NFR-SEC-01] a home address may be used without encryption")
    void homeAddresses(String host) {
        assertThat(ServerConfig.of(host, 3000).isSecure()).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {"8.8.8.8", "172.15.0.1", "172.32.0.1", "192.169.0.1", "100.64.0.1", "0.0.0.0", "example.com",
            "hub.up.railway.app", "10.0.0.1.example.com", "192.168.1.20.nip.io", "nexus.local.example.com", "local",
            "notlocal", "localhost.example.com", "my-hub", "167772161", "0x7f000001", "2001:db8::1", "::ffff:8.8.8.8", "::",
            "fec0::1"})
    @DisplayName("[NFR-SEC-01] an internet address is refused without https, and accepted with it")
    void internetAddresses(String host) {
        assertThat(ServerConfig.isHomeHost(host)).isFalse();
        assertThatThrownBy(() -> ServerConfig.of(host, 3000)).isInstanceOf(IllegalArgumentException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"http://user@192.168.1.20:3000", "http://192.168.1.20@example.com:3000",
            "http://example.com#@192.168.1.20:3000", "http://example.com:3000", "ftp://192.168.1.20:21"})
    @DisplayName("[NFR-SEC-01] userinfo and look-alike links are refused")
    void trickyLinks(String url) {
        assertThatThrownBy(() -> HubLink.parseHubUrl(url)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("[NFR-SEC-01] the refusal says what to do, in the form and in account links")
    void refusalIsPlain() {
        assertThatThrownBy(() -> ServerConfig.parse("example.com", "3000")).hasMessageContaining("needs https://");
        assertThatThrownBy(() -> AccountUrl.parse("http://example.com/reset/abcdefghijklmnopqrstuvwxyz"))
                .hasMessageContaining("needs https://");
    }

    @Test
    @DisplayName("[SRS-8.2] https uses port 443 unless another is given")
    void httpsDefaultsTo443() {
        ServerConfig hub = HubLink.parseHubUrl("https://hub.example.com");
        assertThat(hub).isEqualTo(ServerConfig.parse("https://hub.example.com", ""));
        assertThat(hub.port()).isEqualTo(443);
        assertThat(hub.wsUrl()).isEqualTo("wss://hub.example.com:443/api/v1/ws");
        assertThat(hub.display()).isEqualTo("https://hub.example.com");
        assertThat(HubLink.parse("nexus://connect?url=https%3A%2F%2Fhub.example.com")).isEqualTo(hub);
        assertThat(ServerConfig.parse("https://hub.example.com", "8443").display()).isEqualTo("https://hub.example.com:8443");
        assertThatThrownBy(() -> ServerConfig.parse("192.168.1.20", "")).hasMessageContaining("Port");
    }

    @Test
    @DisplayName("[ADR-0019] confirmation links are web addresses, never nexus:// ones")
    void verifyLinks() {
        String token = "abcdefghijklmnopqrstuvwxyz";
        AccountUrl link = AccountUrl.parse("https://hub.example.com/verify/" + token);
        assertThat(link.kind()).isEqualTo(AccountUrl.Kind.VERIFY);
        assertThatThrownBy(() -> AccountUrl.parse("nexus://verify?token=" + token)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("[NFR-SEC-01] a redirect is never followed, even by a client that would")
    void redirectsAreNotFollowed() throws IOException {
        try (MockWebServer hub = new MockWebServer(); MockWebServer elsewhere = new MockWebServer()) {
            hub.start();
            elsewhere.start();
            hub.enqueue(new MockResponse.Builder().code(307).addHeader("Location", elsewhere.url("/x").toString()).build());
            ApiClient api = new ApiClient(ServerConfig.of(hub.getHostName(), hub.getPort()), () -> "t",
                    new okhttp3.OkHttpClient());
            assertThatThrownBy(api::health).isInstanceOfSatisfying(NexusApiException.class,
                    e -> assertThat(e.status()).isEqualTo(307));
            assertThat(elsewhere.getRequestCount()).isZero();
        }
    }
}
