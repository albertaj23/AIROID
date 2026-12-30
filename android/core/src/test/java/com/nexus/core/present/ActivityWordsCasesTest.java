package com.nexus.core.present;

import static org.assertj.core.api.Assertions.assertThat;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.reflect.TypeToken;
import com.nexus.core.Json;
import com.nexus.core.dto.Capability;
import com.nexus.core.dto.EventRecord;
import java.io.InputStreamReader;
import java.io.Reader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestFactory;

/**
 * [FR-LOG-04] Every case of contracts/fixtures/activity/cases.json, the words table the web and
 * Android clients share. Each case is compared exactly: sentence, detail and categories.
 */
class ActivityWordsCasesTest {
    private static JsonObject fixture() throws Exception {
        try (Reader r = new InputStreamReader(
                ActivityWordsCasesTest.class.getClassLoader().getResourceAsStream("activity/cases.json"),
                StandardCharsets.UTF_8)) {
            return JsonParser.parseReader(r).getAsJsonObject();
        }
    }

    private static String text(JsonObject o, String key) {
        return o != null && o.has(key) && !o.get(key).isJsonNull() ? o.get(key).getAsString() : null;
    }

    static ActivityWords.Context contextOf(JsonObject c) {
        ActivityWords.Context ctx = new ActivityWords.Context();
        JsonObject names = c.has("names") ? c.getAsJsonObject("names") : null;
        ctx.deviceName = text(names, "device");
        ctx.room = text(names, "room");
        if (names != null && names.has("rooms"))
            ctx.rooms = Json.gson().fromJson(names.get("rooms"), new TypeToken<Map<String, String>>() {}.getType());
        if (c.has("capabilities")) {
            Capability[] caps = Json.gson().fromJson(c.get("capabilities"), Capability[].class);
            ctx.capabilities = Arrays.asList(caps);
        }
        return ctx;
    }

    @Test
    @DisplayName("[FR-LOG-04] the fixture has cases to run")
    void fixtureHasCases() throws Exception {
        assertThat(fixture().getAsJsonArray("cases").size()).isGreaterThan(50);
    }

    @TestFactory
    @DisplayName("[FR-LOG-04] every activity case reads the same words as the web client")
    List<DynamicTest> everyCase() throws Exception {
        JsonArray cases = fixture().getAsJsonArray("cases");
        assertThat(cases.size()).as("cases in contracts/fixtures/activity/cases.json").isPositive();
        List<DynamicTest> tests = new ArrayList<>();
        for (JsonElement el : cases) {
            JsonObject c = el.getAsJsonObject();
            tests.add(DynamicTest.dynamicTest(c.get("name").getAsString(), () -> {
                EventRecord event = Json.fromJson(c.get("event").toString(), EventRecord.class);
                ActivityWords.Sentence s = ActivityWords.describe(event, contextOf(c));
                JsonObject expect = c.getAsJsonObject("expect");
                assertThat(s.text).as("sentence").isEqualTo(expect.get("sentence").getAsString());
                assertThat(s.detail).as("detail").isEqualTo(expect.get("detail").getAsString());
                List<String> categories = new ArrayList<>();
                for (JsonElement k : expect.getAsJsonArray("categories")) categories.add(k.getAsString());
                assertThat(s.categories).as("categories").isEqualTo(categories);
            }));
        }
        return tests;
    }
}
