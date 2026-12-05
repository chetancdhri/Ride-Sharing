package com.rideshare.common.events;

import java.time.Instant;

/** The rider rated the driver after a completed trip. Key: driverId. */
public record TripRatedEvent(
        String eventId,
        Instant occurredAt,
        String tripId,
        String driverId,
        int stars) {
}
