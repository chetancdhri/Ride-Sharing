package com.rideshare.trip.domain;

import com.rideshare.proto.location.VehicleType;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TripTest {

    static Trip requested() {
        Instant now = Instant.parse("2026-01-01T00:00:00Z");
        return new Trip("t1", "r1", VehicleType.AUTO, new GeoPoint(1.0, 1.0), new GeoPoint(1.1, 1.1),
                TripStatus.REQUESTED, new FareQuote(BigDecimal.valueOf(120), "INR", 1.0, 5, 10, false),
                PaymentMethod.CASH, "4821", null, null, null, null, null, now, now, 0);
    }

    @Test
    void happyPathLifecycle() {
        Instant t = Instant.now();
        Trip trip = requested().assign("d1", 4, t)
                .start("4821", t)
                .transition(TripStatus.COMPLETED, t);
        assertThat(trip.status()).isEqualTo(TripStatus.COMPLETED);
        assertThat(trip.driverId()).isEqualTo("d1");
        assertThat(trip.version()).isEqualTo(3);
        assertThat(trip.status().isTerminal()).isTrue();
    }

    @Test
    void wrongOtpCannotStartTheTrip() {
        Trip assigned = requested().assign("d1", 4, Instant.now());
        assertThatThrownBy(() -> assigned.start("0000", Instant.now())).isInstanceOf(IncorrectOtpException.class);
        assertThatThrownBy(() -> assigned.start(null, Instant.now())).isInstanceOf(IncorrectOtpException.class);
        assertThat(assigned.start(" 4821 ", Instant.now()).status()).isEqualTo(TripStatus.IN_PROGRESS);
    }

    @Test
    void driverViewHidesTheOtp() {
        Trip assigned = requested().assign("d1", 4, Instant.now());
        assertThat(assigned.forDriver().otp()).isNull();
        assertThat(assigned.forDriver().driverId()).isEqualTo("d1");
    }

    @Test
    void cannotCompleteATripThatNeverStarted() {
        assertThatThrownBy(() -> requested().transition(TripStatus.COMPLETED, Instant.now()))
                .isInstanceOf(IllegalTransitionException.class);
    }

    @Test
    void cannotCancelOnceInProgress() {
        Trip inProgress = requested().assign("d1", 3, Instant.now()).start("4821", Instant.now());
        assertThatThrownBy(() -> inProgress.transition(TripStatus.CANCELLED, Instant.now()))
                .isInstanceOf(IllegalTransitionException.class);
    }

    @Test
    void noDriverFoundRecordsReason() {
        Trip failed = requested().fail("NO_DRIVERS_AVAILABLE", Instant.now());
        assertThat(failed.status()).isEqualTo(TripStatus.NO_DRIVER_FOUND);
        assertThat(failed.failureReason()).isEqualTo("NO_DRIVERS_AVAILABLE");
    }

    @Test
    void onlyACompletedTripCanBeRatedAndOnlyOnce() {
        Instant t = Instant.now();
        Trip assigned = requested().assign("d1", 3, t);
        assertThatThrownBy(() -> assigned.rate(5, t)).isInstanceOf(IllegalTransitionException.class);
        Trip done = assigned.start("4821", t).transition(TripStatus.COMPLETED, t);
        assertThatThrownBy(() -> done.rate(6, t)).isInstanceOf(IllegalArgumentException.class);
        Trip rated = done.rate(4, t);
        assertThat(rated.rating()).isEqualTo(4);
        assertThatThrownBy(() -> rated.rate(5, t)).isInstanceOf(IllegalTransitionException.class);
    }

    @Test
    void onlyTheOfferedDriverCanAcceptAndOnlyInTime() {
        Instant t = Instant.parse("2026-01-01T00:00:00Z");
        Trip offered = requested().offerTo(new Offer("d1", 1.2, 3, t.plusSeconds(20), 1), t);
        assertThat(offered.status()).isEqualTo(TripStatus.REQUESTED);

        assertThatThrownBy(() -> offered.acceptOffer("d2", t)).isInstanceOf(OfferNotAvailableException.class);
        assertThatThrownBy(() -> offered.acceptOffer("d1", t.plusSeconds(20))).isInstanceOf(OfferNotAvailableException.class);

        Trip accepted = offered.acceptOffer("d1", t.plusSeconds(5));
        assertThat(accepted.status()).isEqualTo(TripStatus.DRIVER_ASSIGNED);
        assertThat(accepted.driverId()).isEqualTo("d1");
        assertThat(accepted.pickupEtaMinutes()).isEqualTo(3);
        assertThat(accepted.offer()).isNull();
    }

    @Test
    void declinedOfferLeavesTheTripWaitingForTheNextDriver() {
        Instant t = Instant.now();
        Trip offered = requested().offerTo(new Offer("d1", 1.2, 3, t.plusSeconds(20), 1), t);
        Trip declined = offered.withdrawOffer("d1", t);
        assertThat(declined.status()).isEqualTo(TripStatus.REQUESTED);
        assertThat(declined.offer()).isNull();
        assertThatThrownBy(() -> declined.acceptOffer("d1", t)).isInstanceOf(OfferNotAvailableException.class);
    }

    @Test
    void forgettingTheRiderKeepsTheRideButNotWhoOrWhereExactly() {
        Trip t = new Trip("t9", "rider-9876543210", VehicleType.AUTO,
                new GeoPoint(18.52049, 73.85671, "Home", "12 MG Road, Pune 411001", "Pune"), new GeoPoint(18.5, 73.9),
                TripStatus.COMPLETED, null, PaymentMethod.CASH, "1234", "partner-9123456789", 3, null, 5, null,
                Instant.EPOCH, Instant.EPOCH, 4);
        Trip f = t.forgetRider("deleted-abc", Instant.EPOCH.plusSeconds(5));
        assertThat(f.riderId()).isEqualTo("deleted-abc");
        assertThat(f.driverId()).isEqualTo("partner-9123456789");
        assertThat(f.pickup().lat()).isEqualTo(18.52);
        assertThat(f.pickup().lon()).isEqualTo(73.86);
        assertThat(f.pickup().label()).isNull();
        assertThat(f.pickup().address()).isNull();
        assertThat(f.otp()).isNull();
        assertThat(f.version()).isEqualTo(5);
        assertThat(t.forgetDriver("deleted-x", Instant.EPOCH).driverId()).isEqualTo("deleted-x");
    }
}
