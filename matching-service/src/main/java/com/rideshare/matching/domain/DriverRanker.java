package com.rideshare.matching.domain;

import java.util.Comparator;
import java.util.List;

/**
 * Orders candidates by a weighted cost: pickup distance plus a penalty for lower ratings.
 * With ratingWeight = 1.0, a 4.0-star driver must be 1km closer to beat a 5.0-star driver.
 * Real systems add acceptance rate, heading, trip-chaining, and batch-optimise across requests.
 */
public final class DriverRanker {

    private final double ratingWeight;

    public DriverRanker(double ratingWeight) {
        this.ratingWeight = ratingWeight;
    }

    public double cost(Candidate c) {
        return c.distanceKm() + ratingWeight * Math.max(0, 5.0 - c.rating());
    }

    public List<Candidate> rank(List<Candidate> candidates) {
        return candidates.stream()
                .sorted(Comparator.comparingDouble(this::cost).thenComparing(Candidate::driverId))
                .toList();
    }
}
