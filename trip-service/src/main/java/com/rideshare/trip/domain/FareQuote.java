package com.rideshare.trip.domain;

import java.math.BigDecimal;

/** @param estimated true when pricing-service was unreachable and the fare came from the local fallback */
public record FareQuote(BigDecimal totalFare, String currency, double surgeMultiplier, double distanceKm,
                        int durationMinutes, boolean estimated) {
}
