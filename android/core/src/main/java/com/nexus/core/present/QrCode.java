package com.nexus.core.present;

import java.nio.charset.StandardCharsets;

/**
 * A minimal QR Code encoder (ISO/IEC 18004): byte mode, error correction level M, versions 1-40.
 * Here so that showing a device's provisioning code needs no extra library.
 */
public final class QrCode {
    // Level M, indexed by version (index 0 unused).
    private static final int[] ECC_PER_BLOCK = {0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24,
        28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28};
    private static final int[] BLOCKS = {0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16,
        17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49};

    private final int size;
    private final boolean[][] dark;
    private final boolean[][] function;

    private QrCode(int version) {
        size = version * 4 + 17;
        dark = new boolean[size][size];
        function = new boolean[size][size];
    }

    /** Modules as {@code [y][x]}, true = dark, without the quiet zone. */
    public static boolean[][] encode(String text) {
        byte[] data = text.getBytes(StandardCharsets.UTF_8);
        int version = 1;
        while (version <= 40 && 4 + lengthBits(version) + data.length * 8 > dataCodewords(version) * 8) version++;
        if (version > 40) throw new IllegalArgumentException("Too long for a QR code");

        int capacity = dataCodewords(version);
        byte[] words = new byte[capacity];
        int bit = append(words, 0, 4, 4); // byte mode
        bit = append(words, bit, data.length, lengthBits(version));
        for (byte b : data) bit = append(words, bit, b & 0xFF, 8);
        bit = Math.min(capacity * 8, bit + 4); // terminator (zeros), then whole bytes
        for (int i = (bit + 7) / 8, pad = 0xEC; i < capacity; i++, pad ^= 0xEC ^ 0x11) words[i] = (byte) pad;

        QrCode qr = new QrCode(version);
        qr.drawFunctionPatterns(version);
        qr.drawCodewords(withErrorCorrection(version, words));
        int best = 0;
        int bestPenalty = Integer.MAX_VALUE;
        for (int mask = 0; mask < 8; mask++) {
            qr.applyMask(mask);
            qr.drawFormat(mask);
            int p = qr.penalty();
            if (p < bestPenalty) {
                best = mask;
                bestPenalty = p;
            }
            qr.applyMask(mask); // XOR again to undo
        }
        qr.applyMask(best);
        qr.drawFormat(best);
        return qr.dark;
    }

    private static int lengthBits(int version) {
        return version < 10 ? 8 : 16;
    }

    private static int rawModules(int v) {
        int result = (16 * v + 128) * v + 64;
        if (v >= 2) {
            int align = v / 7 + 2;
            result -= (25 * align - 10) * align - 55;
            if (v >= 7) result -= 36;
        }
        return result;
    }

    private static int dataCodewords(int v) {
        return rawModules(v) / 8 - ECC_PER_BLOCK[v] * BLOCKS[v];
    }

    private static int append(byte[] out, int at, int value, int bits) {
        for (int i = bits - 1; i >= 0; i--, at++) out[at >>> 3] |= (byte) (((value >>> i) & 1) << (7 - (at & 7)));
        return at;
    }

    // ---- Reed-Solomon over GF(256) / 0x11D ----

    private static int multiply(int x, int y) {
        int z = 0;
        for (int i = 7; i >= 0; i--) {
            z = (z << 1) ^ ((z >>> 7) * 0x11D);
            z ^= ((y >>> i) & 1) * x;
        }
        return z;
    }

    private static byte[] divisor(int degree) {
        byte[] result = new byte[degree];
        result[degree - 1] = 1;
        int root = 1;
        for (int i = 0; i < degree; i++) {
            for (int j = 0; j < degree; j++) {
                result[j] = (byte) multiply(result[j] & 0xFF, root);
                if (j + 1 < degree) result[j] ^= result[j + 1];
            }
            root = multiply(root, 2);
        }
        return result;
    }

    private static byte[] remainder(byte[] data, int from, int length, byte[] divisor) {
        byte[] result = new byte[divisor.length];
        for (int i = from; i < from + length; i++) {
            int factor = (data[i] ^ result[0]) & 0xFF;
            System.arraycopy(result, 1, result, 0, result.length - 1);
            result[result.length - 1] = 0;
            for (int j = 0; j < result.length; j++) result[j] ^= (byte) multiply(divisor[j] & 0xFF, factor);
        }
        return result;
    }

    /** Splits into blocks, appends each block's error correction and interleaves them. */
    private static byte[] withErrorCorrection(int version, byte[] data) {
        int blocks = BLOCKS[version];
        int ecc = ECC_PER_BLOCK[version];
        int total = rawModules(version) / 8;
        int shortBlocks = blocks - total % blocks;
        int shortData = total / blocks - ecc;
        byte[] divisor = divisor(ecc);
        int[] start = new int[blocks];
        int[] length = new int[blocks];
        byte[][] check = new byte[blocks][];
        for (int i = 0, k = 0; i < blocks; i++) {
            start[i] = k;
            length[i] = shortData + (i < shortBlocks ? 0 : 1);
            check[i] = remainder(data, k, length[i], divisor);
            k += length[i];
        }
        byte[] out = new byte[total];
        int n = 0;
        for (int i = 0; i <= shortData; i++) {
            for (int b = 0; b < blocks; b++) if (i < length[b]) out[n++] = data[start[b] + i];
        }
        for (int i = 0; i < ecc; i++) {
            for (int b = 0; b < blocks; b++) out[n++] = check[b][i];
        }
        return out;
    }

    // ---- drawing ----

    private void set(int x, int y, boolean d) {
        dark[y][x] = d;
        function[y][x] = true;
    }

    private void drawFunctionPatterns(int version) {
        for (int i = 0; i < size; i++) { // timing
            set(6, i, i % 2 == 0);
            set(i, 6, i % 2 == 0);
        }
        finder(3, 3);
        finder(size - 4, 3);
        finder(3, size - 4);
        if (version >= 2) {
            int count = version / 7 + 2;
            int step = version == 32 ? 26 : (version * 4 + count * 2 + 1) / (count * 2 - 2) * 2;
            int[] at = new int[count];
            at[0] = 6;
            for (int i = count - 1, pos = size - 7; i >= 1; i--, pos -= step) at[i] = pos;
            for (int i = 0; i < count; i++) {
                for (int j = 0; j < count; j++) {
                    if ((i == 0 && j == 0) || (i == 0 && j == count - 1) || (i == count - 1 && j == 0)) continue;
                    alignment(at[i], at[j]);
                }
            }
        }
        drawFormat(0); // reserves the area; redrawn with the chosen mask
        if (version >= 7) {
            int rem = version;
            for (int i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
            int bits = version << 12 | rem;
            for (int i = 0; i < 18; i++) {
                boolean d = ((bits >>> i) & 1) != 0;
                int a = size - 11 + i % 3;
                int b = i / 3;
                set(a, b, d);
                set(b, a, d);
            }
        }
    }

    private void finder(int x, int y) {
        for (int dy = -4; dy <= 4; dy++) {
            for (int dx = -4; dx <= 4; dx++) {
                int distance = Math.max(Math.abs(dx), Math.abs(dy));
                int xx = x + dx;
                int yy = y + dy;
                if (xx >= 0 && xx < size && yy >= 0 && yy < size) set(xx, yy, distance != 2 && distance != 4);
            }
        }
    }

    private void alignment(int x, int y) {
        for (int dy = -2; dy <= 2; dy++) {
            for (int dx = -2; dx <= 2; dx++) set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) != 1);
        }
    }

    private void drawFormat(int mask) {
        int data = mask; // level M has format bits 00
        int rem = data;
        for (int i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
        int bits = (data << 10 | rem) ^ 0x5412;
        for (int i = 0; i <= 5; i++) set(8, i, ((bits >>> i) & 1) != 0);
        set(8, 7, ((bits >>> 6) & 1) != 0);
        set(8, 8, ((bits >>> 7) & 1) != 0);
        set(7, 8, ((bits >>> 8) & 1) != 0);
        for (int i = 9; i < 15; i++) set(14 - i, 8, ((bits >>> i) & 1) != 0);
        for (int i = 0; i < 8; i++) set(size - 1 - i, 8, ((bits >>> i) & 1) != 0);
        for (int i = 8; i < 15; i++) set(8, size - 15 + i, ((bits >>> i) & 1) != 0);
        set(8, size - 8, true);
    }

    private void drawCodewords(byte[] words) {
        int i = 0;
        for (int right = size - 1; right >= 1; right -= 2) {
            if (right == 6) right = 5;
            for (int vert = 0; vert < size; vert++) {
                for (int j = 0; j < 2; j++) {
                    int x = right - j;
                    int y = ((right + 1) & 2) == 0 ? size - 1 - vert : vert;
                    if (!function[y][x] && i < words.length * 8) {
                        dark[y][x] = ((words[i >>> 3] >>> (7 - (i & 7))) & 1) != 0;
                        i++;
                    }
                }
            }
        }
    }

    private void applyMask(int mask) {
        for (int y = 0; y < size; y++) {
            for (int x = 0; x < size; x++) {
                if (function[y][x]) continue;
                boolean invert = switch (mask) {
                    case 0 -> (x + y) % 2 == 0;
                    case 1 -> y % 2 == 0;
                    case 2 -> x % 3 == 0;
                    case 3 -> (x + y) % 3 == 0;
                    case 4 -> (x / 3 + y / 2) % 2 == 0;
                    case 5 -> x * y % 2 + x * y % 3 == 0;
                    case 6 -> (x * y % 2 + x * y % 3) % 2 == 0;
                    default -> ((x + y) % 2 + x * y % 3) % 2 == 0;
                };
                dark[y][x] ^= invert;
            }
        }
    }

    /** The standard's four penalty rules; the mask with the lowest score reads best. */
    private int penalty() {
        int result = 0;
        int darkCount = 0;
        for (int line = 0; line < size; line++) {
            for (boolean vertical : new boolean[] {false, true}) {
                int run = 0;
                boolean previous = false;
                int window = 0;
                for (int i = 0; i < size; i++) {
                    boolean d = vertical ? dark[i][line] : dark[line][i];
                    if (i > 0 && d == previous) {
                        run++;
                        if (run == 5) result += 3;
                        else if (run > 5) result++;
                    } else {
                        run = 1;
                        previous = d;
                    }
                    window = ((window << 1) | (d ? 1 : 0)) & 0x7FF;
                    if (i >= 10 && (window == 0x5D0 || window == 0x05D)) result += 40; // finder-like
                }
            }
        }
        for (int y = 0; y < size; y++) {
            for (int x = 0; x < size; x++) {
                if (dark[y][x]) darkCount++;
                if (x + 1 < size && y + 1 < size && dark[y][x] == dark[y][x + 1]
                        && dark[y][x] == dark[y + 1][x] && dark[y][x] == dark[y + 1][x + 1]) {
                    result += 3;
                }
            }
        }
        int total = size * size;
        result += ((Math.abs(darkCount * 20 - total * 10) + total - 1) / total - 1) * 10;
        return result;
    }
}
