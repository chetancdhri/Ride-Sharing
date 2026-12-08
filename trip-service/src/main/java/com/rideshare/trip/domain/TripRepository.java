package com.rideshare.trip.domain;

import java.util.List;
import java.util.Optional;
import java.util.function.UnaryOperator;

/**
 * Trip storage. {@link #update} must apply the change atomically with respect to other updates of the same
 * trip (a rider cancelling while ride.matched is being applied, two trip-service replicas, ...). If the
 * change function throws, nothing is stored and the exception propagates.
 */
public interface TripRepository {

    Trip save(Trip trip);

    Optional<Trip> findById(String id);

    Optional<Trip> update(String id, UnaryOperator<Trip> change);

    /** Newest first. Null filters are ignored; active = not in a terminal state. */
    List<Trip> search(String riderId, String driverId, Boolean active, int limit);

    void delete(String id);

    /** Forget the per-person indexes of an account that was deleted (its trips were re-labelled first). */
    default void dropIndexes(String personId) {
    }

    /** Index housekeeping for trips past the retention period; returns how many ids were dropped. */
    default int pruneExpired(java.time.Instant now) {
        return 0;
    }
}
