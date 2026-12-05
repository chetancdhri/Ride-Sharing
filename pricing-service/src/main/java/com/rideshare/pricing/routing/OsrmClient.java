package com.rideshare.pricing.routing;

import com.fasterxml.jackson.databind.JsonNode;
import io.github.resilience4j.circuitbreaker.annotation.CircuitBreaker;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Calls an OSRM routing engine. Wrapped in a circuit breaker: when the engine is down or slow, calls fail
 * fast and {@link RouteService} serves an estimated route instead of making riders wait on timeouts.
 */
@Component
public class OsrmClient {

    private final RestClient http;
    private final RoutingProperties props;

    public OsrmClient(RestClient.Builder builder, RoutingProperties props) {
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout((int) props.connectTimeout().toMillis());
        factory.setReadTimeout((int) props.readTimeout().toMillis());
        this.http = builder.baseUrl(props.baseUrl()).requestFactory(factory)
                .defaultHeader("User-Agent", "safar-ride-platform/1.0").build();
        this.props = props;
    }

    @CircuitBreaker(name = "routing")
    public Route route(double fromLat, double fromLon, double toLat, double toLon) {
        // OSRM takes lon,lat; GeoJSON geometry comes back as [lon, lat] pairs too.
        String path = String.format(Locale.ROOT, "/route/v1/driving/%.6f,%.6f;%.6f,%.6f", fromLon, fromLat, toLon, toLat);
        JsonNode body = http.get()
                .uri(path + "?overview=full&geometries=geojson")
                .retrieve()
                .body(JsonNode.class);
        if (body == null || !"Ok".equals(body.path("code").asText()) || body.path("routes").isEmpty()) {
            throw new RoutingException("No route: " + (body == null ? "empty response" : body.path("code").asText()));
        }
        JsonNode best = body.path("routes").get(0);
        List<double[]> points = new ArrayList<>();
        for (JsonNode c : best.path("geometry").path("coordinates")) {
            points.add(new double[]{c.get(1).asDouble(), c.get(0).asDouble()});
        }
        if (points.size() < 2) {
            throw new RoutingException("Route without geometry");
        }
        double km = best.path("distance").asDouble() / 1000.0;
        int minutes = (int) Math.max(1, Math.ceil(best.path("duration").asDouble() / 60.0 * props.trafficFactor()));
        return new Route(Math.round(km * 100) / 100.0, minutes, points, "road");
    }

    public static class RoutingException extends RuntimeException {
        public RoutingException(String message) {
            super(message);
        }
    }
}
