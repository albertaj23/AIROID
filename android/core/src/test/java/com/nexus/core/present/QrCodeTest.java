package com.nexus.core.present;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.security.MessageDigest;
import java.util.HexFormat;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * The encoder's output for these inputs was checked once against an independent decoder (Apple
 * CoreImage's CIDetector, versions 1 to 30+); the hashes pin it.
 */
class QrCodeTest {
    private static final String LINE = "nxu1:dev_01JF8Z3W5Q9V2K7M4N6P8R0001:"
            + "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:relay:relay.example.net:41234:0123456789abcdef0123456789abcdef";

    private static String hash(boolean[][] m) throws Exception {
        StringBuilder b = new StringBuilder();
        for (boolean[] row : m) for (boolean dark : row) b.append(dark ? '1' : '0');
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(b.toString().getBytes()));
    }

    @Test
    @DisplayName("[FR-DEV-01] the smallest version has three finder patterns")
    void smallest() {
        boolean[][] m = QrCode.encode("nxu1");
        assertThat(m.length).isEqualTo(21);
        for (int[] corner : new int[][] {{0, 0}, {14, 0}, {0, 14}}) {
            for (int i = 0; i < 7; i++) assertThat(m[corner[1]][corner[0] + i]).isTrue();
            assertThat(m[corner[1] + 1][corner[0] + 1]).isFalse();
            assertThat(m[corner[1] + 3][corner[0] + 3]).isTrue();
        }
    }

    @Test
    @DisplayName("[FR-DEV-01] verified matrices stay stable; an oversized input is refused")
    void golden() throws Exception {
        assertThat(hash(QrCode.encode(LINE))).isEqualTo("0fd223874fa3c0488f1a90bff872006a98e5a81d9dd11a65d1753dbfcd6dffaf");
        assertThat(hash(QrCode.encode("x".repeat(400)))).isEqualTo("dfca9c41725054d49eaf3e2d4f875b1cd2f657592e5d69adb8b8774d77b01fe3");
        assertThatThrownBy(() -> QrCode.encode("x".repeat(3000))).isInstanceOf(IllegalArgumentException.class);
    }
}
