package com.rideshare.location.domain;

import com.rideshare.common.events.DriverStatus;
import com.rideshare.proto.location.VehicleType;

import java.time.Instant;

/** @param stale no location ping within the heartbeat TTL: the app is probably closed or offline */
public record DriverView(String driverId, VehicleType vehicleType, DriverStatus status, double latitude,
                         double longitude, double rating, Instant lastSeen, String currentTrip, boolean stale) {
}
