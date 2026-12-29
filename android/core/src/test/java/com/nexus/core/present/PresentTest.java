package com.nexus.core.present;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.nexus.core.dto.Capability;
import com.nexus.core.dto.CreateDeviceRequest;
import com.nexus.core.dto.Device;
import com.nexus.core.dto.DeviceListResponse;
import com.nexus.core.dto.Group;
import com.nexus.core.dto.GroupListResponse;
import com.nexus.core.dto.SimulatorProfileList;
import com.nexus.core.dto.UpdateDeviceRequest;
import com.nexus.core.testing.Fixtures;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class PresentTest {
    private static Capability cap(String json) {
        return com.nexus.core.Json.gson().fromJson(json, Capability.class);
    }

    @Test
    @DisplayName("[FR-UI-04] capability types map to switch, slider, chips, text field and read-only text")
    void controlKinds() {
        assertThat(ControlSpec.of(Fixtures.read("BooleanCapability.power", Capability.class)).kind).isEqualTo(ControlSpec.Kind.SWITCH);
        ControlSpec b = ControlSpec.of(Fixtures.read("IntegerCapability.brightness", Capability.class));
        assertThat(b.kind).isEqualTo(ControlSpec.Kind.SLIDER);
        assertThat(b.min).isEqualTo(0);
        assertThat(b.max).isEqualTo(100);
        assertThat(b.step).isEqualTo(1);
        assertThat(b.unit).isEqualTo("%");
        assertThat(ControlSpec.of(Fixtures.read("EnumCapability.mode", Capability.class)).kind).isEqualTo(ControlSpec.Kind.CHIPS);
        assertThat(ControlSpec.of(Fixtures.read("StringCapability.display_text", Capability.class)).kind).isEqualTo(ControlSpec.Kind.TEXT_FIELD);
        assertThat(ControlSpec.of(cap("{\"name\":\"t\",\"type\":\"number\",\"writable\":false}")).kind).isEqualTo(ControlSpec.Kind.READ_ONLY);
        assertThat(ControlSpec.of(cap("{\"name\":\"t\",\"type\":\"hologram\",\"writable\":true}")).kind).isEqualTo(ControlSpec.Kind.UNSUPPORTED);
        assertThat(ControlSpec.of(cap("{\"name\":\"n\",\"type\":\"integer\",\"writable\":true}")).kind).isEqualTo(ControlSpec.Kind.NUMBER_FIELD);
    }

    @Test
    @DisplayName("[FR-UI-05] sliders honour min/max/step and send integers as whole numbers")
    void sliderValues() {
        ControlSpec b = ControlSpec.of(Fixtures.read("IntegerCapability.brightness", Capability.class));
        assertThat(b.sliderPosition(140L)).isEqualTo(100);
        assertThat(b.sliderPosition(-3L)).isEqualTo(0);
        assertThat(b.sliderPosition(null)).isEqualTo(0);
        assertThat(b.toValue(42.0)).isEqualTo(42L);
        ControlSpec t = ControlSpec.of(cap("{\"name\":\"t\",\"type\":\"number\",\"min\":10,\"max\":30,\"step\":0.5,\"writable\":true}"));
        assertThat(t.sliderPosition(21.3)).isEqualTo(21.5);
        assertThat(t.toValue(0.1 + 0.2)).isEqualTo(0.3);
        ControlSpec odd = ControlSpec.of(cap("{\"name\":\"t\",\"type\":\"number\",\"min\":0,\"max\":1,\"step\":0.3,\"writable\":true}"));
        assertThat(odd.step).as("non-divisible step falls back to continuous").isEqualTo(0);
        assertThat(ControlSpec.of(cap("{\"name\":\"n\",\"type\":\"integer\",\"writable\":true}")).parseNumber(" 7 ")).isEqualTo(7L);
        assertThat(t.parseNumber("x")).isNull();
        assertThat(ControlSpec.format(21.0, "°C")).isEqualTo("21 °C");
        assertThat(ControlSpec.format(21.5, null)).isEqualTo("21.5");
    }

    @Test
    @DisplayName("[FR-UI-04] a capability is pending while desired differs from reported")
    void pending() {
        Device d = Fixtures.read("DeviceListResponse.with_state", DeviceListResponse.class).items.get(0);
        assertThat(DevicePresenter.isPending(d, "brightness")).isFalse();
        d.state.desired = new HashMap<>(Map.of("brightness", 80L));
        assertThat(DevicePresenter.isPending(d, "brightness")).isTrue();
        assertThat(DevicePresenter.displayValue(d, "brightness")).isEqualTo(80L);
        d.state.desired = new HashMap<>(Map.of("brightness", 40.0)); // same number, different type
        assertThat(DevicePresenter.isPending(d, "brightness")).isFalse();
    }

    @Test
    @DisplayName("[FR-UI-03] the device list is sectioned by type and filtered by group")
    void rows() {
        List<Device> devices = Fixtures.read("DeviceListResponse.with_state", DeviceListResponse.class).items;
        Map<String, Group> groups = new LinkedHashMap<>();
        for (Group g : Fixtures.read("GroupListResponse.basic", GroupListResponse.class).items) groups.put(g.id, g);
        List<DevicePresenter.Row> all = DevicePresenter.rows(devices, groups, null);
        assertThat(all).extracting(DevicePresenter.Row::key)
                .containsExactly("h:light", "d:" + devices.get(0).id, "h:sensor", "d:" + devices.get(1).id);
        List<DevicePresenter.Row> bedroom = DevicePresenter.rows(devices, groups, "grp_01JF8Z3W5Q9V2K7M4N6P8R0001");
        assertThat(bedroom).extracting(DevicePresenter.Row::key).containsExactly("h:light", "d:" + devices.get(0).id);
        assertThat(DevicePresenter.rows(devices, groups, "grp_01JF8Z3W5Q9V2K7M4N6P8R0002")).isEmpty();
    }

    @Test
    @DisplayName("[FR-SIM-02] add-device request is built from a server profile, not hard-coded capabilities")
    void fromProfile() {
        var p = Fixtures.read("SimulatorProfileList.basic", SimulatorProfileList.class).items.get(0);
        CreateDeviceRequest r = DeviceForms.fromProfile(p, "  Desk  ");
        assertThat(r.name).isEqualTo("Desk");
        assertThat(r.type).isEqualTo("light");
        assertThat(r.connection).isEqualTo("simulator");
        assertThat(r.capabilities).hasSize(2);
        assertThat(r.adapterConfig).containsEntry("profile", "light").containsEntry("latencyMs", 50L);
        assertThat(r.initialState).containsEntry("power", false);
        assertThat(DeviceForms.fromProfile(p, " ").name).isEqualTo("Simulated Light");
    }

    @Test
    @DisplayName("[FR-DEV-04] the edit form sends only changed fields, and nothing when unchanged")
    void update() {
        Map<String, Object> meta = Map.of("room", "bedroom");
        assertThat(DeviceForms.update("A", "light", meta, "A ", "light", Map.of("room", "bedroom"))).isNull();
        UpdateDeviceRequest r = DeviceForms.update("A", "light", meta, "B", "light", meta);
        assertThat(r.name).isEqualTo("B");
        assertThat(r.type).isNull();
        assertThat(r.metadata).isNull();
        assertThat(DeviceForms.update("A", "light", meta, "A", "plug", Map.of()).metadata).isEmpty();
    }

    @Test
    @DisplayName("[FR-DEV-03] metadata text parses to typed scalars and round-trips")
    void metadata() {
        Map<String, Object> m = DeviceForms.parseMetadata("room = bedroom\n\nfloor=1\nlit=true\nratio=0.5\nnote=a=b");
        assertThat(m).containsEntry("room", "bedroom").containsEntry("floor", 1L).containsEntry("lit", true)
                .containsEntry("ratio", 0.5).containsEntry("note", "a=b");
        assertThat(DeviceForms.parseMetadata(DeviceForms.formatMetadata(m))).isEqualTo(m);
        assertThatThrownBy(() -> DeviceForms.parseMetadata("ok=1\nnokey")).hasMessageContaining("Line 2");
        assertThat(DeviceForms.parseMetadata(null)).isEmpty();
    }
}
