package com.rideshare.common.events;

import java.time.Instant;

public record RideMatchFailedEvent(
        String eventId,
        Instant occurredAt,
        String tripId,
        Reason reason) {

    public enum Reason {
        NO_DRIVERS_AVAILABLE,
        LOCATION_SERVICE_UNAVAILABLE
    }
}
