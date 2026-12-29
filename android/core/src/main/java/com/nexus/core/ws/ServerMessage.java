package com.nexus.core.ws;

import com.google.gson.JsonObject;
import com.nexus.core.Json;

/**
 * Server → client realtime message (ADR-0004): { type, id, ts, seq, bootId, data }.
 * Clients must ignore types they do not know; use {@link #dataAs} for the typed payload.
 */
public class ServerMessage {
    public static final String HELLO = "server:hello";
    public static final String STATUS = "server:status";
    public static final String DEVICE_UPDATED = "device:updated";
    public static final String DEVICE_STATUS = "device:status";
    public static final String DEVICE_CREATED = "device:created";
    public static final String DEVICE_CHANGED = "device:changed";
    public static final String DEVICE_DELETED = "device:deleted";
    public static final String GROUP_CHANGED = "group:changed";
    public static final String COMMAND_RESULT = "command:result";
    public static final String PONG = "pong";
    public static final String ACCESS_CHANGED = "access.changed";

    public String type;
    public String id;
    public String ts;
    public long seq;
    public String bootId;
    public JsonObject data;

    public <T> T dataAs(Class<T> cls) {
        return Json.gson().fromJson(data, cls);
    }

    /** Payload class for a known type, or null for types this client does not know. */
    public static Class<?> payloadClass(String type) {
        if (type == null) return null;
        switch (type) {
            case HELLO: return Payloads.Hello.class;
            case STATUS: return Payloads.Status.class;
            case DEVICE_UPDATED: return Payloads.DeviceUpdated.class;
            case DEVICE_STATUS: return Payloads.DeviceStatus.class;
            case DEVICE_CREATED:
            case DEVICE_CHANGED: return Payloads.DeviceEnvelope.class;
            case DEVICE_DELETED: return Payloads.DeviceDeleted.class;
            case GROUP_CHANGED: return Payloads.GroupChanged.class;
            case COMMAND_RESULT: return Payloads.CommandResult.class;
            case PONG: return Payloads.Pong.class;
            case ACCESS_CHANGED: return Payloads.AccessChanged.class;
            default: return null;
        }
    }
}
