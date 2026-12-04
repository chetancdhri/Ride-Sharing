package com.rideshare.trip.domain;

import java.util.EnumSet;
import java.util.Set;

/**
 * <pre>
 *   REQUESTED ──matched──▶ DRIVER_ASSIGNED ──start──▶ IN_PROGRESS ──complete──▶ COMPLETED
 *       │                        │
 *       ├──no driver──▶ NO_DRIVER_FOUND
 *       └──cancel──▶ CANCELLED ◀─┘
 * </pre>
 * For deliveries, IN_PROGRESS means the courier picked the order up from the restaurant.
 */
public enum TripStatus {
    REQUESTED,
    DRIVER_ASSIGNED,
    IN_PROGRESS,
    COMPLETED,
    CANCELLED,
    NO_DRIVER_FOUND;

    private Set<TripStatus> next() {
        return switch (this) {
            case REQUESTED -> EnumSet.of(DRIVER_ASSIGNED, NO_DRIVER_FOUND, CANCELLED);
            case DRIVER_ASSIGNED -> EnumSet.of(IN_PROGRESS, CANCELLED);
            case IN_PROGRESS -> EnumSet.of(COMPLETED);
            case COMPLETED, CANCELLED, NO_DRIVER_FOUND -> EnumSet.noneOf(TripStatus.class);
        };
    }

    public boolean canTransitionTo(TripStatus target) {
        return next().contains(target);
    }

    public boolean isTerminal() {
        return next().isEmpty();
    }
}
