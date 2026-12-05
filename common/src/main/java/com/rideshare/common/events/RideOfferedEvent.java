package com.rideshare.common.events;

import java.time.Instant;

/**
 * matching-service offers the trip to one driver, who has until {@code expiresAt} to accept.
 * {@code attempt} counts offers for this trip, starting at 1. Key: tripId.
 */
public record RideOfferedEvent(
        String eventId,
        Instant occurredAt,
        String tripId,
        String driverId,
        double distanceKm,
        int etaMinutes,
        Instant expiresAt,
        int attempt) {
}
