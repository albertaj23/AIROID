package com.nexus.core.dto;

import java.util.List;

/** GET /simulator/profiles. Mirrors contracts schema; optional fields are null and omitted from JSON. */
public class SimulatorProfileList {
    public List<SimulatorProfile> items;
}
