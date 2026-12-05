package com.rideshare.common.geo;

import java.util.Locale;

/**
 * Where Safar operates: anywhere in India, for rides within a city or to a nearby town.
 * Checked when a fare is quoted and when a ride is booked, so the apps and the API agree.
 */
public final class ServiceArea {

    /** India's bounding box. */
    public static final double MIN_LAT = 6.5, MAX_LAT = 37.1, MIN_LON = 68.1, MAX_LON = 97.5;
    /** Longest ride, straight-line: autos and bikes don't do intercity trips. */
    public static final double MAX_TRIP_KM = 150;

    private ServiceArea() {
    }

    public static boolean inIndia(double lat, double lon) {
        return lat >= MIN_LAT && lat <= MAX_LAT && lon >= MIN_LON && lon <= MAX_LON;
    }

    /** Throws IllegalArgumentException (a 400 for the caller) with a reason a rider can act on. */
    public static void checkRide(double pickupLat, double pickupLon, double dropLat, double dropLon) {
        GeoUtils.validate(pickupLat, pickupLon);
        GeoUtils.validate(dropLat, dropLon);
        if (!inIndia(pickupLat, pickupLon) || !inIndia(dropLat, dropLon)) {
            throw new IllegalArgumentException("Safar rides are available within India only.");
        }
        double km = GeoUtils.haversineKm(pickupLat, pickupLon, dropLat, dropLon);
        if (km > MAX_TRIP_KM) {
            throw new IllegalArgumentException(String.format(Locale.ROOT,
                    "Pickup and drop are %.0f km apart. Rides go up to %.0f km: choose a drop closer to your pickup.",
                    km, MAX_TRIP_KM));
        }
    }
}
