package com.rideshare.location.domain;

import com.rideshare.proto.location.VehicleType;

public record NearbyDriver(String driverId, double latitude, double longitude, double distanceKm,
                           double rating, VehicleType vehicleType) {
}
