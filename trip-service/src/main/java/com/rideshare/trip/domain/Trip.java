package com.rideshare.trip.domain;

import com.rideshare.proto.location.VehicleType;

import java.time.Instant;

/**
 * Immutable snapshot; every state change produces a new instance with a bumped version.
 *
 * @param otp           4-digit ride PIN shown only to the rider. The driver must enter it to start the trip,
 *                      which proves the right rider got into the right vehicle.
 * @param failureReason why the trip did not happen: a matching failure, or who cancelled (RIDER_CANCELLED,
 *                      RIDER_NO_SHOW)
 * @param rating        stars (1-5) the rider gave the driver after a completed trip
 */
public record Trip(
        String id,
        String riderId,
        VehicleType vehicleType,
        GeoPoint pickup,
        GeoPoint dropoff,
        TripStatus status,
        FareQuote fare,
        PaymentMethod paymentMethod,
        String otp,
        String driverId,
        Integer pickupEtaMinutes,
        String failureReason,
        Integer rating,
        Instant createdAt,
        Instant updatedAt,
        long version) {

    public Trip transition(TripStatus target, Instant at) {
        if (!status.canTransitionTo(target)) {
            throw new IllegalTransitionException(id, status, target);
        }
        return copy(target, otp, driverId, pickupEtaMinutes, failureReason, rating, at, version + 1);
    }

    public Trip assign(String driver, int etaMinutes, Instant at) {
        Trip t = transition(TripStatus.DRIVER_ASSIGNED, at);
        return t.copy(t.status, otp, driver, etaMinutes, null, rating, at, t.version);
    }

    public Trip start(String enteredOtp, Instant at) {
        if (status == TripStatus.DRIVER_ASSIGNED && (enteredOtp == null || !otp.equals(enteredOtp.trim()))) {
            throw new IncorrectOtpException();
        }
        return transition(TripStatus.IN_PROGRESS, at);
    }

    public Trip cancel(String reason, Instant at) {
        Trip t = transition(TripStatus.CANCELLED, at);
        return t.copy(t.status, otp, driverId, pickupEtaMinutes, reason, rating, at, t.version);
    }

    public Trip fail(String reason, Instant at) {
        Trip t = transition(TripStatus.NO_DRIVER_FOUND, at);
        return t.copy(t.status, otp, null, null, reason, rating, at, t.version);
    }

    /** The rider rates the driver once, after a completed trip. */
    public Trip rate(int stars, Instant at) {
        if (stars < 1 || stars > 5) {
            throw new IllegalArgumentException("Rating must be 1 to 5 stars");
        }
        if (status != TripStatus.COMPLETED || driverId == null) {
            throw new IllegalTransitionException("Only a completed trip can be rated (trip " + id + " is " + status + ")");
        }
        if (rating != null) {
            throw new IllegalTransitionException("Trip " + id + " is already rated");
        }
        return copy(status, otp, driverId, pickupEtaMinutes, failureReason, stars, at, version + 1);
    }

    /** Same trip with a different driver id, used to release a driver matched after cancellation. */
    public Trip withDriver(String driver) {
        return copy(status, otp, driver, pickupEtaMinutes, failureReason, rating, updatedAt, version);
    }

    /** The driver-facing view: everything except the OTP, which the rider tells the driver in person. */
    public Trip forDriver() {
        return copy(status, null, driverId, pickupEtaMinutes, failureReason, rating, updatedAt, version);
    }

    private Trip copy(TripStatus newStatus, String newOtp, String newDriver, Integer eta, String reason,
                      Integer newRating, Instant at, long newVersion) {
        return new Trip(id, riderId, vehicleType, pickup, dropoff, newStatus, fare, paymentMethod, newOtp, newDriver,
                eta, reason, newRating, createdAt, at, newVersion);
    }
}
