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
        return route(fromLat, fromLon, toLat, toLon, null);
    }

    /**
     * @param heading the vehicle's direction of travel (degrees from north), so the route starts the way it is
     *                facing instead of an immediate U-turn; null when unknown. If no road matches that heading
     *                (a one-way street, a GPS error), the route is asked for again without it.
     */
    @CircuitBreaker(name = "routing")
    public Route route(double fromLat, double fromLon, double toLat, double toLon, Integer heading) {
        // OSRM takes lon,lat; GeoJSON geometry comes back as [lon, lat] pairs too.
        String path = String.format(Locale.ROOT, "/route/v1/driving/%.6f,%.6f;%.6f,%.6f", fromLon, fromLat, toLon, toLat);
        String query = "?overview=full&geometries=geojson&steps=true";
        JsonNode body = null;
        if (heading != null) {
            body = http.get().uri(path + query + "&bearings=" + Math.floorMod(heading, 360) + ",60;")
                    .retrieve().onStatus(s -> s.is4xxClientError(), (req, res) -> { }).body(JsonNode.class);
        }
        if (body == null || !"Ok".equals(body.path("code").asText()) || body.path("routes").isEmpty()) {
            body = http.get().uri(path + query).retrieve().body(JsonNode.class);
        }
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
        return new Route(Math.round(km * 100) / 100.0, minutes, points, "road", steps(best));
    }

    private static List<Route.Step> steps(JsonNode route) {
        List<Route.Step> out = new ArrayList<>();
        for (JsonNode leg : route.path("legs")) {
            for (JsonNode s : leg.path("steps")) {
                JsonNode m = s.path("maneuver");
                String type = m.path("type").asText("");
                if (type.equals("notification")) continue;
                String modifier = m.hasNonNull("modifier") ? m.get("modifier").asText() : null;
                String road = s.path("name").asText("");
                if (road.isEmpty() && s.hasNonNull("ref")) road = s.get("ref").asText();
                JsonNode loc = m.path("location");
                if (loc.size() < 2) continue;
                Integer exit = m.hasNonNull("exit") ? m.get("exit").asInt() : null;
                out.add(new Route.Step(loc.get(1).asDouble(), loc.get(0).asDouble(), Maneuvers.osrmName(type, modifier),
                        Maneuvers.osrmInstruction(type, modifier, road, exit), road, (int) Math.round(s.path("distance").asDouble())));
            }
        }
        return out;
    }

    public static class RoutingException extends RuntimeException {
        public RoutingException(String message) {
            super(message);
        }
    }
}
