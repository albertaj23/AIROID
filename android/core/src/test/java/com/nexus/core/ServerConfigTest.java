package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class ServerConfigTest {
    @Test
    @DisplayName("[SRS-8.2] builds base and ws URLs from a manually entered IPv4 host")
    void ipv4Urls() {
        ServerConfig c = ServerConfig.of(" 192.168.1.20 ", 3000);
        assertThat(c.baseUrl()).isEqualTo("http://192.168.1.20:3000/api/v1/");
        assertThat(c.wsUrl()).isEqualTo("ws://192.168.1.20:3000/api/v1/ws");
        assertThat(c.display()).isEqualTo("192.168.1.20:3000");
    }

    @Test
    @DisplayName("[SRS-8.2] accepts host names and lower-cases them")
    void hostnames() {
        assertThat(ServerConfig.of("Nexus.local", 8080).baseUrl()).isEqualTo("http://nexus.local:8080/api/v1/");
        assertThat(ServerConfig.of("localhost", 1).host()).isEqualTo("localhost");
        assertThat(ServerConfig.of("my-hub.local", 65535).wsUrl()).isEqualTo("ws://my-hub.local:65535/api/v1/ws");
    }

    @Test
    @DisplayName("[SRS-8.2] accepts IPv6 literals with or without brackets and renders them bracketed")
    void ipv6() {
        assertThat(ServerConfig.of("[fe80::1]", 3000).baseUrl()).isEqualTo("http://[fe80::1]:3000/api/v1/");
        assertThat(ServerConfig.of("FE80::1", 3000).host()).isEqualTo("[fe80::1]");
        assertThat(ServerConfig.of("[::1]", 3000).wsUrl()).isEqualTo("ws://[::1]:3000/api/v1/ws");
        assertThat(ServerConfig.of(true, "2001:db8:0:0:0:0:2:1", 3000).host()).isEqualTo("[2001:db8:0:0:0:0:2:1]");
        assertThat(ServerConfig.of("[::ffff:192.168.1.2]", 3000).host()).isEqualTo("[::ffff:192.168.1.2]");
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "   ", "256.1.1.1", "192.168.1", "01.2.3.4", "host:3000", "bad_host", "-lead.com",
            "[fe80::1", "[]", "[1::2::3]", "[12345::1]", "[1:2:3:4:5:6:7:8:9]", "[fe80::1%en0]", "http://x", "1.2.3"})
    @DisplayName("[NFR-SEC-03] rejects invalid hosts with a message")
    void rejectsHosts(String host) {
        assertThat(ServerConfig.hostError(host)).isNotNull();
        assertThatThrownBy(() -> ServerConfig.of(host, 3000)).isInstanceOf(IllegalArgumentException.class).hasMessageNotContaining("null");
    }

    @ParameterizedTest
    @ValueSource(ints = {0, -1, 65536, 100000})
    @DisplayName("[NFR-SEC-03] rejects ports outside 1-65535")
    void rejectsPorts(int port) {
        assertThat(ServerConfig.portError(port)).isNotNull();
        assertThatThrownBy(() -> ServerConfig.of("192.168.1.2", port)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("[NFR-SEC-03] parses a typed port and rejects non-numbers")
    void parsesPort() {
        assertThat(ServerConfig.parse("10.0.2.2", " 3000 ").port()).isEqualTo(3000);
        assertThatThrownBy(() -> ServerConfig.parse("10.0.2.2", "abc")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> ServerConfig.parse("10.0.2.2", null)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("[SRS-8.2] configs compare by normalized host and port")
    void equality() {
        assertThat(ServerConfig.of("HUB.local", 3000)).isEqualTo(ServerConfig.of("hub.local ", 3000));
        assertThat(ServerConfig.of("hub.local", 3000)).isNotEqualTo(ServerConfig.of("hub.local", 3001));
    }

    @Test
    @DisplayName("[NFR-SEC-02] hubKey normalises scheme, host case and port: the key tokens are stored under")
    void hubKey() {
        assertThat(ServerConfig.of("Hub.Local", 3000).hubKey()).isEqualTo("http://hub.local:3000");
        assertThat(ServerConfig.of(true, "hub.local", 3000).hubKey()).isEqualTo("https://hub.local:3000");
        assertThat(ServerConfig.of("fe80::1", 3000).hubKey()).isEqualTo("http://[fe80::1]:3000");
        assertThat(ServerConfig.of(true, "hub.local", 3000)).isNotEqualTo(ServerConfig.of("hub.local", 3000));
    }

    @Test
    @DisplayName("[SRS-8.2] the setup form accepts an http:// or https:// prefix on the host")
    void parseSchemePrefix() {
        assertThat(ServerConfig.parse("https://Hub.local/", "8443").baseUrl()).isEqualTo("https://hub.local:8443/api/v1/");
        assertThat(ServerConfig.parse("HTTP://10.0.0.5", "3000")).isEqualTo(ServerConfig.of("10.0.0.5", 3000));
        assertThat(ServerConfig.of(true, "hub.local", 8443).formHost()).isEqualTo("https://hub.local");
        assertThat(ServerConfig.of(true, "hub.local", 8443).display()).isEqualTo("https://hub.local:8443");
        assertThatThrownBy(() -> ServerConfig.parse("ftp://hub", "21")).isInstanceOf(IllegalArgumentException.class);
    }
}
