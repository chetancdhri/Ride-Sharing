package com.rideshare.location.domain;

import com.rideshare.common.events.DriverLocationUpdatedEvent;
import com.rideshare.common.events.DriverStatus;
import com.rideshare.common.events.Topics;
import com.rideshare.common.geo.GeoUtils;
import com.rideshare.common.kafka.EventJson;
import com.rideshare.proto.location.VehicleType;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.util.List;
import java.util.UUID;

@Service
public class LocationService {

    private static final Logger log = LoggerFactory.getLogger(LocationService.class);

    private final DriverGeoRepository repository;
    private final KafkaTemplate<String, String> kafka;
    private final Clock clock;

    private RegisteredDrivers registered = new RegisteredDrivers(true);

    @Autowired
    void setRegisteredDrivers(RegisteredDrivers registered) {
        this.registered = registered;
    }

    /**
     * Outside demo mode, demo drivers left in Redis by an earlier run (the fleet simulator's sim-* drivers, test
     * drivers) are removed at startup, so the apps only ever show registered partners.
     */
    @EventListener(ApplicationReadyEvent.class)
    public void removeDemoDrivers() {
        if (registered.demoMode()) {
            return;
        }
        int removed = 0;
        for (String id : repository.allIds()) {
            if (!registered.allowed(id)) {
                repository.remove(id);
                removed++;
            }
        }
        if (removed > 0) {
            log.info("Removed {} demo drivers: only registered partners are shown (DEMO_DRIVERS=true keeps them)", removed);
        }
    }

    public LocationService(DriverGeoRepository repository, KafkaTemplate<String, String> kafka, Clock clock) {
        this.repository = repository;
        this.kafka = kafka;
        this.clock = clock;
    }

    public DriverStatus updateLocation(String driverId, VehicleType type, double lat, double lon, Double rating,
                                       String name, String vehicleNumber) {
        GeoUtils.validate(lat, lon);
        requireIndexedType(type);
        if (repository.recentlyDeleted(driverId)) throw new DeletedException();
        DriverStatus status = repository.updateLocation(driverId, type, lat, lon, rating, name, vehicleNumber);
        publishLocation(driverId, type, status, lat, lon);
        return status;
    }

    /** A partner tried to delete their account during a ride. */
    public static class OnRideException extends RuntimeException {
        public OnRideException() {
            super("Finish your current ride before deleting your account");
        }
    }

    /** A ping from an app still open after its account was deleted (it would bring the profile back). */
    public static class DeletedException extends RuntimeException {
        public DeletedException() {
            super("This partner account was deleted.");
        }
    }

    /** Thrown when a suspended partner tries to go on duty. */
    public static class SuspendedException extends RuntimeException {
        public SuspendedException() {
            super("Your Safar partner account is suspended. Please contact Safar support.");
        }
    }

    public boolean isSuspended(String driverId) {
        return repository.suspendedIds().contains(driverId);
    }

    public java.util.Set<String> suspendedIds() {
        return repository.suspendedIds();
    }

    /** Suspends a partner (admin): taken off duty now, and kept off duty and out of matching until reinstated. */
    public void suspend(String driverId) {
        repository.suspend(driverId);
        var d = repository.find(driverId);
        if (d.isPresent() && d.get().status() == DriverStatus.AVAILABLE) {
            setStatus(driverId, DriverStatus.OFFLINE);
        }
        log.info("Driver {} suspended", driverId);
    }

    public void reinstate(String driverId) {
        repository.reinstate(driverId);
        log.info("Driver {} reinstated", driverId);
    }

    /** Status changes are published too, so pricing sees supply drop the moment a driver is booked. */
    public boolean setStatus(String driverId, DriverStatus status) {
        if (status == DriverStatus.AVAILABLE && isSuspended(driverId)) {
            throw new SuspendedException();
        }
        var snapshot = repository.setStatus(driverId, status);
        snapshot.ifPresent(d -> publishLocation(driverId, d.vehicleType(), status, d.latitude(), d.longitude()));
        return snapshot.isPresent();
    }

    public DriverGeoRepository.TransitionResult assignTrip(String driverId, String tripId) {
        var result = repository.assignTrip(driverId, tripId);
        if (result == DriverGeoRepository.TransitionResult.APPLIED) {
            repository.rememberTripDriver(tripId, driverId);
            repository.snapshot(driverId).ifPresent(d ->
                    publishLocation(driverId, d.vehicleType(), DriverStatus.BUSY, d.latitude(), d.longitude()));
        }
        return result;
    }

    public DriverGeoRepository.TransitionResult releaseTrip(String driverId, String tripId) {
        var result = repository.releaseTrip(driverId, tripId);
        if (result == DriverGeoRepository.TransitionResult.APPLIED && isSuspended(driverId)) {
            setStatus(driverId, DriverStatus.OFFLINE); // suspended during the ride: off duty once it ends
            return result;
        }
        if (result == DriverGeoRepository.TransitionResult.APPLIED) {
            repository.snapshot(driverId).ifPresent(d ->
                    publishLocation(driverId, d.vehicleType(), DriverStatus.AVAILABLE, d.latitude(), d.longitude()));
        }
        return result;
    }

    public java.util.Optional<Double> addRating(String driverId, String tripId, int stars) {
        return repository.addRating(driverId, tripId, stars);
    }

    /** The partner of a trip, as its rider may see them: live position only while that trip is in progress. */
    public java.util.Optional<DriverView> forTrip(String tripId) {
        return repository.driverForTrip(tripId).flatMap(this::find).map(d -> tripId.equals(d.currentTrip()) ? d
                : new DriverView(d.driverId(), d.vehicleType(), d.status(), 0, 0, d.rating(), null, null, d.stale(),
                d.name(), d.vehicleNumber()));
    }

    /** The partner deleted their account: their profile, position and indexes go (a suspension stays on record). */
    public void deleteAccount(String driverId) {
        if (repository.currentStatus(driverId).orElse(null) == DriverStatus.BUSY) {
            throw new OnRideException();
        }
        repository.setStatus(driverId, DriverStatus.OFFLINE).ifPresent(d ->
                publishLocation(driverId, d.vehicleType(), DriverStatus.OFFLINE, d.latitude(), d.longitude()));
        repository.remove(driverId);
        repository.markDeleted(driverId);
    }

    public java.util.Optional<DriverView> find(String driverId) {
        return repository.find(driverId);
    }

    public List<DriverView> findAll() {
        return repository.findAll().stream().filter(d -> registered.allowed(d.driverId())).toList();
    }

    public List<NearbyDriver> findNearby(double lat, double lon, double radiusKm, VehicleType type, int limit) {
        GeoUtils.validate(lat, lon);
        requireIndexedType(type);
        if (radiusKm <= 0 || limit <= 0) {
            throw new IllegalArgumentException("radiusKm and limit must be positive");
        }
        var suspended = repository.suspendedIds();
        return repository.findNearby(lat, lon, radiusKm, type, limit).stream()
                .filter(d -> registered.allowed(d.driverId()) && !suspended.contains(d.driverId())).toList();
    }

    @Scheduled(fixedDelayString = "${location.eviction-interval:PT15S}")
    public void evictStaleDrivers() {
        int evicted = repository.evictStale();
        if (evicted > 0) {
            log.info("Evicted {} stale drivers from geo index", evicted);
        }
    }

    /**
     * Location pings are the supply signal for surge pricing. Publishing is fire-and-forget:
     * losing one ping is harmless because the next one arrives seconds later.
     */
    private void publishLocation(String driverId, VehicleType type, DriverStatus status, double lat, double lon) {
        var event = new DriverLocationUpdatedEvent(UUID.randomUUID().toString(), clock.instant(),
                driverId, type, status, lat, lon);
        kafka.send(Topics.DRIVER_LOCATION, driverId, EventJson.write(event))
                .whenComplete((r, ex) -> {
                    if (ex != null) {
                        log.warn("Failed to publish location for driver {}: {}", driverId, ex.getMessage());
                    }
                });
    }

    private static void requireIndexedType(VehicleType type) {
        if (type == null || type == VehicleType.VEHICLE_TYPE_UNSPECIFIED || type == VehicleType.UNRECOGNIZED) {
            throw new IllegalArgumentException("vehicleType must be one of " + DriverGeoRepository.indexedTypes());
        }
    }
}
