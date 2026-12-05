package com.rideshare.trip.domain;

import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.function.UnaryOperator;

/**
 * Process-local store, used by unit tests and when {@code trips.store=memory}. Updates go through
 * {@link ConcurrentMap#computeIfPresent}, which serialises concurrent changes to one trip.
 */
public class InMemoryTripRepository implements TripRepository {

    private final ConcurrentMap<String, Trip> trips = new ConcurrentHashMap<>();

    @Override
    public Trip save(Trip trip) {
        trips.put(trip.id(), trip);
        return trip;
    }

    @Override
    public Optional<Trip> findById(String id) {
        return Optional.ofNullable(trips.get(id));
    }

    @Override
    public Optional<Trip> update(String id, UnaryOperator<Trip> change) {
        return Optional.ofNullable(trips.computeIfPresent(id, (k, current) -> change.apply(current)));
    }

    @Override
    public List<Trip> search(String riderId, String driverId, Boolean active, int limit) {
        return trips.values().stream()
                .filter(t -> riderId == null || riderId.equals(t.riderId()))
                .filter(t -> driverId == null || driverId.equals(t.driverId()))
                .filter(t -> active == null || active != t.status().isTerminal())
                .sorted(Comparator.comparing(Trip::createdAt).reversed())
                .limit(Math.max(1, Math.min(limit, 200)))
                .toList();
    }

    @Override
    public void delete(String id) {
        trips.remove(id);
    }
}
