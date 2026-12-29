package com.nexus.core.ws;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.List;

/** Client → server realtime message: { type, id?, data }. */
public class ClientMessage {
    public String type;
    public String id;
    public JsonObject data;

    public static ClientMessage subscribeAll() {
        JsonObject data = new JsonObject();
        data.addProperty("scope", "all");
        return of("client:subscribe", data);
    }

    public static ClientMessage subscribe(List<String> deviceIds) {
        JsonArray ids = new JsonArray();
        deviceIds.forEach(ids::add);
        JsonObject scope = new JsonObject();
        scope.add("deviceIds", ids);
        JsonObject data = new JsonObject();
        data.add("scope", scope);
        return of("client:subscribe", data);
    }

    public static ClientMessage ping(String nonce) {
        JsonObject data = new JsonObject();
        if (nonce != null) data.addProperty("nonce", nonce);
        return of("client:ping", data);
    }

    private static ClientMessage of(String type, JsonObject data) {
        ClientMessage m = new ClientMessage();
        m.type = type;
        m.data = data;
        return m;
    }
}
