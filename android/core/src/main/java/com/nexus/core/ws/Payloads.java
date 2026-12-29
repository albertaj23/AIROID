package com.nexus.core.ws;

import com.nexus.core.dto.Access;
import com.nexus.core.dto.CommandRecord;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.DeviceState;
import com.nexus.core.dto.Group;
import java.util.List;

/** Typed `data` payloads of {@link ServerMessage}. */
public final class Payloads {
    private Payloads() {}

    /** access.changed: resnapshot and drop what is no longer visible (ADR-0015). */
    public static class AccessChanged {
        public Access access;
    }

    public static class Hello {
        public int protocolVersion;
        public String serverTime;
        public long heartbeatMs;
    }

    public static class Status {
        /** ok | degraded | shutting_down */
        public String status;
        public List<String> urls;
    }

    public static class DeviceUpdated {
        public DeviceState state;
        public List<String> changed;
    }

    public static class DeviceStatus {
        public String deviceId;
        public String status;
        public long version;
    }

    /** device:created and device:changed. */
    public static class DeviceEnvelope {
        public Device device;
    }

    public static class DeviceDeleted {
        public String deviceId;
    }

    public static class GroupChanged {
        public String groupId;
        public Group group;
        public boolean deleted;
    }

    public static class CommandResult {
        public CommandRecord command;
    }

    public static class Pong {
        public String nonce;
    }
}
