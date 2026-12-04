package com.rideshare.common.geo;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;

class GeoUtilsTest {

    @Test
    void geohashMatchesKnownReferenceValues() {
        // Reference values from the original geohash.org examples
        assertThat(GeoUtils.geohash(57.64911, 10.40744, 11)).isEqualTo("u4pruydqqvj");
        assertThat(GeoUtils.geohash(42.6, -5.6, 5)).isEqualTo("ezs42");
    }

    @Test
    void nearbyPointsShareACell() {
        String a = GeoUtils.geohash(12.9716, 77.5946, 5);
        String b = GeoUtils.geohash(12.9720, 77.5950, 5);
        assertThat(a).isEqualTo(b);
    }

    @Test
    void haversineBangaloreToChennaiIsAbout290km() {
        double km = GeoUtils.haversineKm(12.9716, 77.5946, 13.0827, 80.2707);
        assertThat(km).isCloseTo(290.2, within(2.0));
    }

    @Test
    void rejectsInvalidCoordinates() {
        assertThatThrownBy(() -> GeoUtils.geohash(91, 0, 5)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> GeoUtils.validate(0, 181)).isInstanceOf(IllegalArgumentException.class);
    }
}
