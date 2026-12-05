package com.rideshare.common.events;

import java.time.Instant;

/** The offered driver declined, or let the offer expire; matching tries the next driver. Key: tripId. */
public record OfferDeclinedEvent(
        String eventId,
        Instant occurredAt,
        String tripId,
        String driverId,
        Reason reason) {

    public enum Reason {
        DECLINED,
        EXPIRED
    }
}
