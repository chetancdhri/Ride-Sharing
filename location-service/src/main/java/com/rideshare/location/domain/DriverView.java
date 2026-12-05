package com.rideshare.location.domain;

import com.rideshare.common.events.DriverStatus;
import com.rideshare.proto.location.VehicleType;

import java.time.Instant;

/**
 * @param stale         no location ping within the heartbeat TTL: the app is probably closed or offline
 * @param vehicleNumber registration plate, e.g. KA 01 AB 1234, shown to the rider for safety
 */
public record DriverView(String driverId, VehicleType vehicleType, DriverStatus status, double latitude,
                         double longitude, double rating, Instant lastSeen, String currentTrip, boolean stale,
                         String name, String vehicleNumber) {
}
