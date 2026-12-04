package com.rideshare.trip.domain;

import com.rideshare.common.events.TripType;
import com.rideshare.proto.location.VehicleType;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TripTest {

    static Trip requested() {
        Instant now = Instant.parse("2026-01-01T00:00:00Z");
        return new Trip("t1", "r1", TripType.RIDE, VehicleType.CAR, new GeoPoint(1.0, 1.0), new GeoPoint(1.1, 1.1),
                TripStatus.REQUESTED, new FareQuote(BigDecimal.TEN, "USD", 1.0, 5, 10, false),
                null, null, null, now, now, 0);
    }

    @Test
    void happyPathLifecycle() {
        Instant t = Instant.now();
        Trip trip = requested().assign("d1", 4, t)
                .transition(TripStatus.IN_PROGRESS, t)
                .transition(TripStatus.COMPLETED, t);
        assertThat(trip.status()).isEqualTo(TripStatus.COMPLETED);
        assertThat(trip.driverId()).isEqualTo("d1");
        assertThat(trip.version()).isEqualTo(3);
        assertThat(trip.status().isTerminal()).isTrue();
    }

    @Test
    void cannotCompleteATripThatNeverStarted() {
        assertThatThrownBy(() -> requested().transition(TripStatus.COMPLETED, Instant.now()))
                .isInstanceOf(IllegalTransitionException.class);
    }

    @Test
    void cannotCancelOnceInProgress() {
        Trip inProgress = requested().assign("d1", 3, Instant.now()).transition(TripStatus.IN_PROGRESS, Instant.now());
        assertThatThrownBy(() -> inProgress.transition(TripStatus.CANCELLED, Instant.now()))
                .isInstanceOf(IllegalTransitionException.class);
    }

    @Test
    void noDriverFoundRecordsReason() {
        Trip failed = requested().fail("NO_DRIVERS_AVAILABLE", Instant.now());
        assertThat(failed.status()).isEqualTo(TripStatus.NO_DRIVER_FOUND);
        assertThat(failed.failureReason()).isEqualTo("NO_DRIVERS_AVAILABLE");
    }
}
