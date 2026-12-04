package com.rideshare.common.events;

import java.time.Instant;

/** Published when a trip leaves the active state; frees the driver for new matches. */
public record TripEndedEvent(
        String eventId,
        Instant occurredAt,
        String tripId,
        String driverId,
        Outcome outcome) {

    public enum Outcome {
        COMPLETED,
        CANCELLED
    }
}
