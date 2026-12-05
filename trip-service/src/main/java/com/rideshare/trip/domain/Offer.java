package com.rideshare.trip.domain;

import java.time.Instant;

/** The trip is waiting for this driver to accept, until {@code expiresAt}. */
public record Offer(String driverId, double distanceKm, int etaMinutes, Instant expiresAt, int attempt) {

    public boolean expired(Instant now) {
        return !now.isBefore(expiresAt);
    }
}
