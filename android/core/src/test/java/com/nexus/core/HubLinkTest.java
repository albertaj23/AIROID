package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** The {@code nexus://connect?url=…} pairing link (AND-003, BE-010): a URL only, never a secret. */
class HubLinkTest {
    @Test
    @DisplayName("[SRS-8.2] parses the QR link of an http hub")
    void parsesHttp() {
        ServerConfig c = HubLink.parse("nexus://connect?url=http%3A%2F%2F192.168.1.20%3A3000");
        assertThat(c).isEqualTo(ServerConfig.of("192.168.1.20", 3000));
        assertThat(c.hubKey()).isEqualTo("http://192.168.1.20:3000");
    }

    @Test
    @DisplayName("[SRS-8.2] https hubs, a trailing slash, IPv6 and host names are accepted")
    void variants() {
        assertThat(HubLink.parse("nexus://connect?url=https%3A%2F%2Fhub.local%3A8443%2F").baseUrl())
                .isEqualTo("https://hub.local:8443/api/v1/");
        assertThat(HubLink.parse("nexus://connect?url=https%3A%2F%2Fhub.local%3A8443").wsUrl())
                .isEqualTo("wss://hub.local:8443/api/v1/ws");
        assertThat(HubLink.parse("NEXUS://connect?url=http%3A%2F%2F%5Bfe80%3A%3A1%5D%3A3000").host()).isEqualTo("[fe80::1]");
    }

    @Test
    @DisplayName("[NFR-SEC-01] every parameter except url is ignored: a link can never carry a token")
    void ignoresOtherParameters() {
        ServerConfig c = HubLink.parse("nexus://connect?token=secret-abc&url=http%3A%2F%2F10.0.0.5%3A3000&user=admin&password=x");
        assertThat(c).isEqualTo(ServerConfig.of("10.0.0.5", 3000));
        assertThat(c.toString()).doesNotContain("secret").doesNotContain("admin");
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "https://example.com/connect?url=http%3A%2F%2F10.0.0.5%3A3000", // wrong scheme
            "nexus://pair?url=http%3A%2F%2F10.0.0.5%3A3000", // wrong action
            "nexus://connect", // no url
            "nexus://connect?url=", // empty url
            "nexus://connect?url=ftp%3A%2F%2F10.0.0.5%3A21", // not http(s)
            "nexus://connect?url=javascript%3Aalert(1)",
            "nexus://connect?url=http%3A%2F%2F10.0.0.5", // no port
            "nexus://connect?url=http%3A%2F%2F%3A3000", // no host
            "nexus://connect?url=http%3A%2F%2Fadmin%3Apw%4010.0.0.5%3A3000", // credentials
            "nexus://connect?url=http%3A%2F%2F10.0.0.5%3A3000%2Fapi%2Fv1", // a path
            "nexus://connect?url=http%3A%2F%2F10.0.0.5%3A3000%3Ftoken%3Dx", // a query on the hub URL
            "nexus://connect?url=http%3A%2F%2F10.0.0.5%3A99999", // bad port
            "nexus://connect?url=http%3A%2F%2F10.0.0.5%3A3000&url=http%3A%2F%2F10.0.0.6%3A3000", // two hubs
            "nexus://connect?url=%E0%A4%A", // bad escape
            "not a uri at all",
    })
    @DisplayName("[NFR-SEC-01] rejects anything but one http(s)://host:port")
    void rejects(String link) {
        assertThatThrownBy(() -> HubLink.parse(link)).isInstanceOf(IllegalArgumentException.class).hasMessageNotContaining("Exception");
    }

    @Test
    @DisplayName("[NFR-SEC-01] a null link is rejected")
    void rejectsNull() {
        assertThatThrownBy(() -> HubLink.parse(null)).isInstanceOf(IllegalArgumentException.class);
    }
}
