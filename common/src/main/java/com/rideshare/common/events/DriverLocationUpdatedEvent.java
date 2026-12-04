package com.rideshare.common.events;

import com.rideshare.proto.location.VehicleType;

import java.time.Instant;

public record DriverLocationUpdatedEvent(
        String eventId,
        Instant occurredAt,
        String driverId,
        VehicleType vehicleType,
        DriverStatus status,
        double latitude,
        double longitude) {
}
