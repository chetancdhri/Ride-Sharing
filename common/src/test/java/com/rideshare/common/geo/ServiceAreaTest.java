package com.rideshare.common.geo;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ServiceAreaTest {

    @Test
    void cityRidesAnywhereInIndiaAreFine() {
        assertThatCode(() -> ServiceArea.checkRide(31.104, 77.173, 31.08, 77.20)).doesNotThrowAnyException();   // Shimla
        assertThatCode(() -> ServiceArea.checkRide(9.92, 78.12, 9.95, 78.10)).doesNotThrowAnyException();      // Madurai
        assertThatCode(() -> ServiceArea.checkRide(18.52, 73.85, 19.07, 72.88)).doesNotThrowAnyException();    // Pune -> Mumbai, ~120 km
    }

    @Test
    void rejectsFarApartAndOutsideIndia() {
        assertThatThrownBy(() -> ServiceArea.checkRide(31.10, 77.17, 18.56, 73.92))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("km apart");
        assertThatThrownBy(() -> ServiceArea.checkRide(51.5, -0.12, 51.51, -0.1))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("within India");
    }
}
