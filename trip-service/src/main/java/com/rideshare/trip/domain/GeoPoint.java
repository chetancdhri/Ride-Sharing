package com.rideshare.trip.domain;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/** @param label optional human-readable place, e.g. "MG Road Metro", shown to the driver */
public record GeoPoint(@NotNull @DecimalMin("-90") @DecimalMax("90") Double lat,
                       @NotNull @DecimalMin("-180") @DecimalMax("180") Double lon,
                       @Size(max = 120) String label) {

    public GeoPoint(Double lat, Double lon) {
        this(lat, lon, null);
    }
}
