package com.nexus.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class NexusCoreTest {
    @Test
    @DisplayName("[FR-UI-07] builds the hub base URL from manual host and port")
    void buildsBaseUrl() {
        assertThat(NexusCore.baseUrl(" 192.168.1.20 ", 3000)).isEqualTo("http://192.168.1.20:3000/api/v1/");
    }

    @Test
    @DisplayName("[NFR-SEC-03] rejects an invalid port")
    void rejectsBadPort() {
        assertThatThrownBy(() -> NexusCore.baseUrl("h", 0)).isInstanceOf(IllegalArgumentException.class);
    }
}
