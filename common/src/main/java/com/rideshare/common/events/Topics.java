package com.rideshare.common.events;

/**
 * Kafka topic names. Keys are chosen so per-entity ordering is preserved:
 * trip topics are keyed by tripId, driver topics by driverId.
 */
public final class Topics {
    /** trip-service -> matching-service, pricing-service (demand signal). Key: tripId. */
    public static final String RIDE_REQUESTED = "ride.requested";
    /** matching-service -> trip-service, location-service. Key: tripId. */
    public static final String RIDE_MATCHED = "ride.matched";
    /** matching-service -> trip-service. Key: tripId. */
    public static final String RIDE_MATCH_FAILED = "ride.match-failed";
    /** trip-service -> location-service, matching-service. Key: tripId. */
    public static final String TRIP_ENDED = "trip.ended";
    /** location-service -> pricing-service (supply signal). Key: driverId. */
    public static final String DRIVER_LOCATION = "driver.location";
    /** trip-service -> location-service (driver rating average). Key: driverId. */
    public static final String TRIP_RATED = "trip.rated";

    private Topics() {
    }
}
