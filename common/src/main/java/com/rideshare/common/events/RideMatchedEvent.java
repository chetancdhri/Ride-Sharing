package com.rideshare.common.events;

import java.time.Instant;

public record RideMatchedEvent(
        String eventId,
        Instant occurredAt,
        String tripId,
        String driverId,
        double driverLat,
        double driverLon,
        double distanceKm,
        int etaMinutes) {
}
