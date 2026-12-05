package com.rideshare.trip.domain;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotNull;

/**
 * An exact point (the pin the rider placed) and what it is called.
 *
 * @param label   the place, e.g. "Pune Junction", shown to the driver
 * @param address the rest of the address (street, area, city, state, PIN) so the driver finds the exact spot
 * @param city    the city or town, for the apps' headers and the driver's request card
 * Over-long names (some addresses are very long) are shortened rather than refusing the booking.
 */
public record GeoPoint(@NotNull @DecimalMin("-90") @DecimalMax("90") Double lat,
                       @NotNull @DecimalMin("-180") @DecimalMax("180") Double lon,
                       String label,
                       String address,
                       String city) {

    public GeoPoint {
        label = clip(label, 160);
        address = clip(address, 300);
        city = clip(city, 80);
    }

    private static String clip(String s, int max) {
        if (s == null) return null;
        String t = s.strip().replaceAll("\\s+", " ");
        if (t.isEmpty()) return null;
        return t.length() <= max ? t : t.substring(0, max - 1).strip() + "…";
    }

    public GeoPoint(Double lat, Double lon) {
        this(lat, lon, null, null, null);
    }
}
