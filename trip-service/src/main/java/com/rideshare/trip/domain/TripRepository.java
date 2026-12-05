package com.rideshare.trip.domain;

import org.springframework.stereotype.Repository;

import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.function.UnaryOperator;

/**
 * In-memory store so the project runs with only Redis + Kafka. Updates go through
 * {@link ConcurrentMap#compute}, which serialises concurrent changes to one trip (e.g. a rider
 * cancelling while the ride.matched event is being applied). Swap for Postgres with an optimistic
 * {@code version} column in production.
 */
@Repository
public class TripRepository {

    private final ConcurrentMap<String, Trip> trips = new ConcurrentHashMap<>();

    public Trip save(Trip trip) {
        trips.put(trip.id(), trip);
        return trip;
    }

    public Optional<Trip> findById(String id) {
        return Optional.ofNullable(trips.get(id));
    }

    public Optional<Trip> update(String id, UnaryOperator<Trip> change) {
        return Optional.ofNullable(trips.computeIfPresent(id, (k, current) -> change.apply(current)));
    }

    public java.util.stream.Stream<Trip> stream() {
        return trips.values().stream();
    }

    public void delete(String id) {
        trips.remove(id);
    }
}
