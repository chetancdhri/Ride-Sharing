package com.rideshare.pricing.routing;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rideshare.common.geo.GeoUtils;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Locale;

/**
 * Road routes for fares, ETAs and the maps. Routes are cached in Redis by start and end rounded to ~10 m,
 * so map refreshes, every fare option and every service replica share one routing-engine call.
 * If the engine is unreachable the route is estimated (straight line x road factor) and not cached,
 * so real routes return as soon as the engine is back.
 */
@Service
public class RouteService {

    private static final Logger log = LoggerFactory.getLogger(RouteService.class);
    private static final ObjectMapper JSON = new ObjectMapper();

    private final OsrmClient osrm;
    private final StringRedisTemplate redis;
    private final RoutingProperties props;

    public RouteService(OsrmClient osrm, StringRedisTemplate redis, RoutingProperties props) {
        this.osrm = osrm;
        this.redis = redis;
        this.props = props;
    }

    public Route route(double fromLat, double fromLon, double toLat, double toLon) {
        GeoUtils.validate(fromLat, fromLon);
        GeoUtils.validate(toLat, toLon);
        String key = String.format(Locale.ROOT, "route:%.4f,%.4f:%.4f,%.4f", fromLat, fromLon, toLat, toLon);
        Route cached = readCache(key);
        if (cached != null) {
            return cached;
        }
        try {
            Route road = osrm.route(fromLat, fromLon, toLat, toLon);
            writeCache(key, road);
            return road;
        } catch (RuntimeException e) {
            log.debug("Routing engine unavailable ({}), estimating route", e.toString());
            return estimate(fromLat, fromLon, toLat, toLon);
        }
    }

    Route estimate(double fromLat, double fromLon, double toLat, double toLon) {
        double km = GeoUtils.haversineKm(fromLat, fromLon, toLat, toLon) * props.roadFactor();
        int minutes = (int) Math.max(1, Math.ceil(km / props.fallbackKmh() * 60));
        return new Route(Math.round(km * 100) / 100.0, minutes,
                List.of(new double[]{fromLat, fromLon}, new double[]{toLat, toLon}), "estimate");
    }

    private Route readCache(String key) {
        try {
            String json = redis.opsForValue().get(key);
            if (json == null) {
                return null;
            }
            CachedRoute c = JSON.readValue(json, CachedRoute.class);
            return new Route(c.distanceKm(), c.durationMinutes(), c.points(), "road");
        } catch (Exception e) {
            return null; // a cache problem must never break routing
        }
    }

    private void writeCache(String key, Route route) {
        try {
            redis.opsForValue().set(key, JSON.writeValueAsString(
                    new CachedRoute(route.distanceKm(), route.durationMinutes(), route.points())), props.cacheTtl());
        } catch (Exception e) {
            log.debug("Could not cache route: {}", e.toString());
        }
    }

    record CachedRoute(double distanceKm, int durationMinutes, List<double[]> points) {
    }

}
