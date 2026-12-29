package com.nexus.core.testing;

import com.nexus.core.Json;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;

/** Golden contract fixtures ({@code contracts/fixtures/valid}, on the test classpath). */
public final class Fixtures {
    private Fixtures() {}

    /** Raw JSON of {@code valid/<name>.json}, e.g. {@code json("DeviceListResponse.with_state")}. */
    public static String json(String name) {
        return resource("valid/" + name + ".json");
    }

    /** Raw JSON of {@code forward/<name>.json}: payloads from a newer hub (ADR-0007). */
    public static String forward(String name) {
        return resource("forward/" + name + ".json");
    }

    private static String resource(String path) {
        try (InputStream in = Fixtures.class.getClassLoader().getResourceAsStream(path)) {
            if (in == null) throw new IllegalArgumentException("missing fixture " + path);
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** A fixture parsed into a DTO with the production Gson. */
    public static <T> T read(String name, Class<T> type) {
        return Json.gson().fromJson(json(name), type);
    }
}
