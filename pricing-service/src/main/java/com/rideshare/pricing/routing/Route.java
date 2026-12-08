package com.rideshare.pricing.routing;

import java.util.List;

/**
 * A drivable route.
 *
 * @param points          the road path as [lat, lon] pairs, start to end, at the routing engine's full precision
 * @param durationMinutes driving time in city traffic
 * @param source          "road" from the routing engine, "estimate" when it was unreachable (straight line)
 * @param steps           turn-by-turn manoeuvres along the path (empty for an estimate)
 */
public record Route(double distanceKm, int durationMinutes, List<double[]> points, String source, List<Step> steps) {

    /**
     * One manoeuvre, where it happens and what to do there.
     *
     * @param maneuver       kebab-case type: depart, turn-left, turn-right, slight-left, sharp-right, uturn-left,
     *                       straight, merge, ramp-left, fork-right, roundabout-left, roundabout-right, arrive, ...
     * @param instruction    what the driver is told, e.g. "Turn left onto FC Road"
     * @param road           the road taken after the manoeuvre (may be empty)
     * @param distanceMeters length of the stretch that follows, up to the next manoeuvre
     */
    public record Step(double lat, double lon, String maneuver, String instruction, String road, int distanceMeters) {
    }

    public Route {
        steps = steps == null ? List.of() : List.copyOf(steps);
    }

    public Route(double distanceKm, int durationMinutes, List<double[]> points, String source) {
        this(distanceKm, durationMinutes, points, source, List.of());
    }

    public boolean estimated() {
        return "estimate".equals(source);
    }
}
