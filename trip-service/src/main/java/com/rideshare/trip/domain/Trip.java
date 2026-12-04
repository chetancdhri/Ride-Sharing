package com.rideshare.trip.domain;

import com.rideshare.common.events.TripType;
import com.rideshare.proto.location.VehicleType;

import java.time.Instant;

/** Immutable snapshot; every state change produces a new instance with a bumped version. */
public record Trip(
        String id,
        String riderId,
        TripType type,
        VehicleType vehicleType,
        GeoPoint pickup,
        GeoPoint dropoff,
        TripStatus status,
        FareQuote fare,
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
        return new Trip(id, riderId, type, vehicleType, pickup, dropoff, target, fare, driverId,
                pickupEtaMinutes, failureReason, createdAt, at, version + 1);
    }

    public Trip assign(String driver, int etaMinutes, Instant at) {
        Trip t = transition(TripStatus.DRIVER_ASSIGNED, at);
        return new Trip(id, riderId, type, vehicleType, pickup, dropoff, t.status, fare, driver,
                etaMinutes, null, createdAt, at, t.version);
    }

    public Trip fail(String reason, Instant at) {
        Trip t = transition(TripStatus.NO_DRIVER_FOUND, at);
        return new Trip(id, riderId, type, vehicleType, pickup, dropoff, t.status, fare, null,
                null, reason, createdAt, at, t.version);
    }
}
