package com.rideshare.location.domain;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class RegisteredDriversTest {

    @Test
    void onlyRegisteredPartnersUnlessDemoMode() {
        var normal = new RegisteredDrivers(false);
        assertThat(normal.allowed("partner-9876543210")).isTrue();
        assertThat(normal.allowed("sim-pune-auto-01")).isFalse();
        assertThat(normal.allowed("auto-1")).isFalse();
        assertThat(normal.allowed(null)).isFalse();

        var demo = new RegisteredDrivers(true);
        assertThat(demo.allowed("sim-pune-auto-01")).isTrue();
    }
}
