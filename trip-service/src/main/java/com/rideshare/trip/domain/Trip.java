package com.rideshare.trip.domain;

import com.rideshare.proto.location.VehicleType;

import java.time.Instant;

/**
 * Immutable snapshot; every state change produces a new instance with a bumped version.
 *
 * @param otp 4-digit ride PIN shown only to the rider. The driver must enter it to start the trip,
 *            which proves the right rider got into the right vehicle.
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
        Instant createdAt,
        Instant updatedAt,
        long version) {

    public Trip transition(TripStatus target, Instant at) {
        if (!status.canTransitionTo(target)) {
            throw new IllegalTransitionException(id, status, target);
        }
        return new Trip(id, riderId, vehicleType, pickup, dropoff, target, fare, paymentMethod, otp, driverId,
                pickupEtaMinutes, failureReason, createdAt, at, version + 1);
    }

    public Trip assign(String driver, int etaMinutes, Instant at) {
        Trip t = transition(TripStatus.DRIVER_ASSIGNED, at);
        return new Trip(id, riderId, vehicleType, pickup, dropoff, t.status, fare, paymentMethod, otp, driver,
                etaMinutes, null, createdAt, at, t.version);
    }

    public Trip start(String enteredOtp, Instant at) {
        if (status == TripStatus.DRIVER_ASSIGNED && (enteredOtp == null || !otp.equals(enteredOtp.trim()))) {
            throw new IncorrectOtpException();
        }
        return transition(TripStatus.IN_PROGRESS, at);
    }

    public Trip fail(String reason, Instant at) {
        Trip t = transition(TripStatus.NO_DRIVER_FOUND, at);
        return new Trip(id, riderId, vehicleType, pickup, dropoff, t.status, fare, paymentMethod, otp, null,
                null, reason, createdAt, at, t.version);
    }

    /** Same trip with a different driver id, used to release a driver matched after cancellation. */
    public Trip withDriver(String driver) {
        return new Trip(id, riderId, vehicleType, pickup, dropoff, status, fare, paymentMethod, otp, driver,
                pickupEtaMinutes, failureReason, createdAt, updatedAt, version);
    }

    /** The driver-facing view: everything except the OTP, which the rider tells the driver in person. */
    public Trip forDriver() {
        return new Trip(id, riderId, vehicleType, pickup, dropoff, status, fare, paymentMethod, null, driverId,
                pickupEtaMinutes, failureReason, createdAt, updatedAt, version);
    }
}
