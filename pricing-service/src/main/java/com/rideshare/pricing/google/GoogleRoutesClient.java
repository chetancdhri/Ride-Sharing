package com.rideshare.pricing.google;

import com.fasterxml.jackson.databind.JsonNode;
import com.rideshare.pricing.routing.OsrmClient.RoutingException;
import com.rideshare.pricing.routing.Route;
import io.github.resilience4j.circuitbreaker.annotation.CircuitBreaker;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import java.util.List;
import java.util.Map;

/**
 * Google Routes API (computeRoutes): the driving route with live-traffic duration.
 * Only the three fields used are requested (the field mask also sets the price tier).
 */
@Component
public class GoogleRoutesClient {

    private final RestClient http;
    private final GoogleMapsProperties props;

    public GoogleRoutesClient(RestClient.Builder builder, GoogleMapsProperties props) {
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout((int) props.connectTimeout().toMillis());
        factory.setReadTimeout((int) props.readTimeout().toMillis());
        this.http = builder.baseUrl(props.routesUrl()).requestFactory(factory).build();
        this.props = props;
    }

    public boolean enabled() {
        return props.enabled();
    }

    @CircuitBreaker(name = "googleRouting")
    public Route route(double fromLat, double fromLon, double toLat, double toLon) {
        return route(fromLat, fromLon, toLat, toLon, null);
    }

    /** @param heading the vehicle's direction of travel (degrees from north), or null */
    @CircuitBreaker(name = "googleRouting")
    public Route route(double fromLat, double fromLon, double toLat, double toLon, Integer heading) {
        Map<String, Object> origin = heading == null ? waypoint(fromLat, fromLon)
                : Map.of("location", Map.of("latLng", Map.of("latitude", fromLat, "longitude", fromLon),
                        "heading", Math.floorMod(heading, 360)));
        Map<String, Object> body = Map.of(
                "origin", origin,
                "destination", waypoint(toLat, toLon),
                "travelMode", "DRIVE",
                "routingPreference", "TRAFFIC_AWARE",
                "regionCode", "IN",
                "languageCode", props.language(),
                "units", "METRIC");
        JsonNode res = http.post().uri("/directions/v2:computeRoutes")
                .contentType(MediaType.APPLICATION_JSON)
                .header("X-Goog-Api-Key", props.apiKey())
                .header("X-Goog-FieldMask", "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,"
                        + "routes.legs.steps.distanceMeters,routes.legs.steps.startLocation,routes.legs.steps.navigationInstruction")
                .body(body).retrieve().body(JsonNode.class);
        JsonNode best = res == null ? null : res.path("routes").path(0);
        if (best == null || best.isMissingNode() || best.path("polyline").path("encodedPolyline").asText().isEmpty()) {
            throw new RoutingException("No route");
        }
        List<double[]> points = Polyline.decode(best.path("polyline").path("encodedPolyline").asText());
        if (points.size() < 2) {
            throw new RoutingException("Route without geometry");
        }
        double km = best.path("distanceMeters").asDouble() / 1000.0;
        // duration is like "754s"; it already includes traffic, so no traffic factor here.
        double seconds = Double.parseDouble(best.path("duration").asText("0s").replace("s", ""));
        return new Route(Math.round(km * 100) / 100.0, (int) Math.max(1, Math.ceil(seconds / 60.0)), points, "road",
                steps(best, points));
    }

    /** Google's steps: each starts with the manoeuvre at its start location. An arrival step is added at the end. */
    private static List<Route.Step> steps(JsonNode route, List<double[]> points) {
        List<Route.Step> out = new java.util.ArrayList<>();
        for (JsonNode leg : route.path("legs")) {
            for (JsonNode s : leg.path("steps")) {
                JsonNode ll = s.path("startLocation").path("latLng");
                if (!ll.has("latitude")) continue;
                JsonNode ni = s.path("navigationInstruction");
                String instruction = ni.path("instructions").asText("").replace('\n', ' ').trim();
                out.add(new Route.Step(ll.path("latitude").asDouble(), ll.path("longitude").asDouble(),
                        out.isEmpty() ? "depart" : com.rideshare.pricing.routing.Maneuvers.googleName(ni.path("maneuver").asText(null)),
                        instruction.isEmpty() ? "Continue" : instruction, "", s.path("distanceMeters").asInt()));
            }
        }
        if (!out.isEmpty()) {
            double[] end = points.get(points.size() - 1);
            out.add(new Route.Step(end[0], end[1], "arrive", "You have arrived", "", 0));
        }
        return out;
    }

    private static Map<String, Object> waypoint(double lat, double lon) {
        return Map.of("location", Map.of("latLng", Map.of("latitude", lat, "longitude", lon)));
    }
}
