package com.rideshare.pricing.routing;

import java.util.List;

/**
 * A drivable route.
 *
 * @param points          the road path as [lat, lon] pairs, start to end
 * @param durationMinutes driving time in city traffic
 * @param source          "road" from the routing engine, "estimate" when it was unreachable (straight line)
 */
public record Route(double distanceKm, int durationMinutes, List<double[]> points, String source) {

    public boolean estimated() {
        return "estimate".equals(source);
    }
}
