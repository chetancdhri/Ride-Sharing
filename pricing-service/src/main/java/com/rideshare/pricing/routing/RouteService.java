package com.rideshare.pricing.routing;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rideshare.common.geo.GeoUtils;
import com.rideshare.pricing.google.GoogleMapsProperties;
import com.rideshare.pricing.google.GoogleRoutesClient;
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
 * With a Google Maps key, Google's traffic-aware route comes first (cached only briefly: traffic changes),
 * then OSRM, then the estimate.
 */
@Service
public class RouteService {

    private static final Logger log = LoggerFactory.getLogger(RouteService.class);
    private static final ObjectMapper JSON = new ObjectMapper();

    private final OsrmClient osrm;
    private final GoogleRoutesClient google;
    private final GoogleMapsProperties googleProps;
    private final StringRedisTemplate redis;
    private final RoutingProperties props;

    @org.springframework.beans.factory.annotation.Autowired
    public RouteService(OsrmClient osrm, GoogleRoutesClient google, GoogleMapsProperties googleProps,
                        StringRedisTemplate redis, RoutingProperties props) {
        this.osrm = osrm;
        this.google = google;
        this.googleProps = googleProps;
        this.redis = redis;
        this.props = props;
    }

    public RouteService(OsrmClient osrm, StringRedisTemplate redis, RoutingProperties props) {
        this(osrm, null, null, redis, props);
    }

    public Route route(double fromLat, double fromLon, double toLat, double toLon) {
        GeoUtils.validate(fromLat, fromLon);
        GeoUtils.validate(toLat, toLon);
        String key = String.format(Locale.ROOT, "route:%.4f,%.4f:%.4f,%.4f", fromLat, fromLon, toLat, toLon);
        Route cached = readCache(key);
        if (cached != null) {
            return cached;
        }
        if (google != null && google.enabled()) {
            try {
                Route road = google.route(fromLat, fromLon, toLat, toLon);
                writeCache(key, road, googleProps.routeCacheTtl());
                return road;
            } catch (RuntimeException e) {
                log.debug("Google Routes unavailable ({}), using OSRM", e.toString());
            }
        }
        try {
            Route road = osrm.route(fromLat, fromLon, toLat, toLon);
            writeCache(key, road, props.cacheTtl());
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

    private void writeCache(String key, Route route, java.time.Duration ttl) {
        try {
            redis.opsForValue().set(key, JSON.writeValueAsString(
                    new CachedRoute(route.distanceKm(), route.durationMinutes(), route.points())), ttl);
        } catch (Exception e) {
            log.debug("Could not cache route: {}", e.toString());
        }
    }

    record CachedRoute(double distanceKm, int durationMinutes, List<double[]> points) {
    }

}
