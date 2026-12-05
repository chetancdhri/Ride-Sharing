package com.rideshare.trip.domain;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class GeoPointTest {

    @Test
    void longNamesAreShortenedNotRefused() {
        GeoPoint p = new GeoPoint(18.52, 73.87, "  Pune   Junction ", "x".repeat(500), " ");
        assertThat(p.label()).isEqualTo("Pune Junction");
        assertThat(p.address()).hasSize(300).endsWith("…");
        assertThat(p.city()).isNull();
    }
}
