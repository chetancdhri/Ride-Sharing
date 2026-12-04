package com.rideshare.common.events;

import com.rideshare.proto.location.VehicleType;

import java.time.Instant;

public record RideRequestedEvent(
        String eventId,
        Instant occurredAt,
        String tripId,
        String riderId,
        TripType tripType,
        VehicleType vehicleType,
        double pickupLat,
        double pickupLon,
        double dropoffLat,
        double dropoffLon,
        double surgeMultiplier) {
}
