package com.nexus.core.present;

import com.nexus.core.dto.Capability;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.Group;
import java.util.List;

/**
 * What a group can do as one action (design §18.3): offered only for capabilities that at least
 * one member can write. Power first (All on / All off), then brightness for the members that have it.
 */
public final class GroupActions {
    public static final String POWER = "power";
    public static final String BRIGHTNESS = "brightness";

    public final int members;
    /** Members with a writable boolean {@code power}. */
    public final int powerCount;
    /** Members with a writable numeric {@code brightness}. */
    public final int brightnessCount;
    /** Range of the first member's brightness (defaults 0..100). */
    public final double brightnessMin;
    public final double brightnessMax;

    private GroupActions(int members, int powerCount, int brightnessCount, double min, double max) {
        this.members = members;
        this.powerCount = powerCount;
        this.brightnessCount = brightnessCount;
        this.brightnessMin = min;
        this.brightnessMax = max;
    }

    public boolean hasPower() {
        return powerCount > 0;
    }

    public boolean hasBrightness() {
        return brightnessCount > 0;
    }

    public static GroupActions of(Group group, List<Device> devices) {
        int members = 0;
        int power = 0;
        int brightness = 0;
        double min = 0;
        double max = 100;
        boolean rangeSet = false;
        if (group != null && group.deviceIds != null && devices != null) {
            for (Device d : devices) {
                if (!group.deviceIds.contains(d.id)) continue;
                members++;
                Capability p = writable(d, POWER);
                if (p != null && "boolean".equals(p.type)) power++;
                Capability b = writable(d, BRIGHTNESS);
                if (b != null && ("integer".equals(b.type) || "number".equals(b.type))) {
                    brightness++;
                    if (!rangeSet) {
                        if (b.min != null) min = b.min;
                        if (b.max != null) max = b.max;
                        rangeSet = true;
                    }
                }
            }
        }
        return new GroupActions(members, power, brightness, min, max);
    }

    private static Capability writable(Device d, String name) {
        if (d.capabilities == null) return null;
        for (Capability c : d.capabilities) {
            if (name.equals(c.name) && Boolean.TRUE.equals(c.writable)) return c;
        }
        return null;
    }
}
