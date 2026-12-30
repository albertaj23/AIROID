package com.nexus.core.present;

import static org.assertj.core.api.Assertions.assertThat;

import com.nexus.core.Json;
import com.nexus.core.dto.MyNetwork;
import java.util.Set;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** [FR-LOG-04] Who may see activity, from the hub's canSeeActivity (contract 2.4.0). */
class ActivityAccessRulesTest {
    @Test
    @DisplayName("[FR-LOG-04] only a network the hub hides is hidden; no network selected hides nothing")
    void hiddenOnlyWhenNamed() {
        assertThat(ActivityAccessRules.allowed(null, Set.of("net_a"))).isTrue();
        assertThat(ActivityAccessRules.allowed("net_a", Set.of())).isTrue();
        assertThat(ActivityAccessRules.allowed("net_a", Set.of("net_a"))).isFalse();
        assertThat(ActivityAccessRules.allowed("net_b", Set.of("net_a"))).isTrue();
    }

    @Test
    @DisplayName("[FR-LOG-04] canSeeActivity false is read; an absent field is not a refusal")
    void readsTheField() {
        MyNetwork off = Json.fromJson("{\"id\":\"net_a\",\"name\":\"Home\",\"role\":\"member\",\"canSeeActivity\":false}", MyNetwork.class);
        MyNetwork absent = Json.fromJson("{\"id\":\"net_b\",\"name\":\"Office\",\"role\":\"member\"}", MyNetwork.class);
        assertThat(off.canSeeActivity).isFalse();
        assertThat(absent.canSeeActivity).isNull();
    }
}
