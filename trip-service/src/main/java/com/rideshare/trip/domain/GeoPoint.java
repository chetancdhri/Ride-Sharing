package com.rideshare.trip.domain;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/**
 * An exact point (the pin the rider placed) and what it is called.
 *
 * @param label   the place, e.g. "Pune Junction", shown to the driver
 * @param address the rest of the address (street, area, city, state, PIN) so the driver finds the exact spot
 * @param city    the city or town, for the apps' headers and the driver's request card
 */
public record GeoPoint(@NotNull @DecimalMin("-90") @DecimalMax("90") Double lat,
                       @NotNull @DecimalMin("-180") @DecimalMax("180") Double lon,
                       @Size(max = 160) String label,
                       @Size(max = 300) String address,
                       @Size(max = 80) String city) {

    public GeoPoint(Double lat, Double lon) {
        this(lat, lon, null, null, null);
    }
}
