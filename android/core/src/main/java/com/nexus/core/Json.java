package com.nexus.core;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParseException;
import com.google.gson.ToNumberPolicy;
import com.google.gson.TypeAdapter;
import com.google.gson.TypeAdapterFactory;
import com.google.gson.reflect.TypeToken;
import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonWriter;
import com.nexus.core.dto.Capability;
import java.io.IOException;

/**
 * The one Gson configuration used for every API/WS payload (nulls omitted, ints kept as Long).
 * Responses are read tolerantly (ADR-0007): unknown fields are ignored, and a capability of a type
 * this client does not know becomes an {@link Capability#UNSUPPORTED} capability instead of failing
 * the whole response (AND-003).
 */
public final class Json {
    private static final Gson GSON = new GsonBuilder()
            .disableHtmlEscaping()
            .setObjectToNumberStrategy(ToNumberPolicy.LONG_OR_DOUBLE)
            .registerTypeAdapterFactory(new CapabilityAdapterFactory())
            .create();

    private Json() {}

    public static Gson gson() {
        return GSON;
    }

    /** Parses JSON into a DTO (for callers that do not depend on Gson directly, e.g. the app). */
    public static <T> T fromJson(String json, Class<T> type) {
        return GSON.fromJson(json, type);
    }

    /** Serializes a DTO with the contract conventions (absent optional fields are omitted). */
    public static String toJson(Object value) {
        return GSON.toJson(value);
    }

    /** Reads each capability as a tree first, so an unknown or unreadable one degrades alone. */
    static final class CapabilityAdapterFactory implements TypeAdapterFactory {
        @Override
        @SuppressWarnings("unchecked")
        public <T> TypeAdapter<T> create(Gson gson, TypeToken<T> type) {
            if (type.getRawType() != Capability.class) return null;
            TypeAdapter<Capability> delegate = gson.getDelegateAdapter(this, TypeToken.get(Capability.class));
            TypeAdapter<JsonElement> trees = gson.getAdapter(JsonElement.class);
            return (TypeAdapter<T>) new TypeAdapter<Capability>() {
                @Override
                public void write(JsonWriter out, Capability value) throws IOException {
                    if (value != null && value.raw != null && Capability.UNSUPPORTED.equals(value.type)) {
                        trees.write(out, value.raw);
                    } else {
                        delegate.write(out, value);
                    }
                }

                @Override
                public Capability read(JsonReader in) throws IOException {
                    JsonElement tree = trees.read(in);
                    if (tree == null || tree.isJsonNull()) return null;
                    JsonObject o = tree.isJsonObject() ? tree.getAsJsonObject() : new JsonObject();
                    String kind = string(o, "type");
                    if (kind != null && Capability.KNOWN_TYPES.contains(kind)) {
                        try {
                            return delegate.fromJsonTree(o);
                        } catch (JsonParseException | IllegalStateException | NumberFormatException e) {
                            // A known type with fields this client cannot read: degrade it alone.
                        }
                    }
                    Capability c = new Capability();
                    c.name = string(o, "name");
                    c.label = string(o, "label");
                    JsonElement w = o.get("writable");
                    if (w != null && w.isJsonPrimitive() && w.getAsJsonPrimitive().isBoolean()) c.writable = w.getAsBoolean();
                    c.type = Capability.UNSUPPORTED;
                    c.originalType = kind;
                    c.raw = o.deepCopy();
                    return c;
                }
            };
        }

        private static String string(JsonObject o, String key) {
            JsonElement e = o.get(key);
            return e != null && e.isJsonPrimitive() && e.getAsJsonPrimitive().isString() ? e.getAsString() : null;
        }
    }
}
