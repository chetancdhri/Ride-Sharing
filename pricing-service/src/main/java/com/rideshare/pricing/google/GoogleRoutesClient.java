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
        Map<String, Object> body = Map.of(
                "origin", waypoint(fromLat, fromLon),
                "destination", waypoint(toLat, toLon),
                "travelMode", "DRIVE",
                "routingPreference", "TRAFFIC_AWARE",
                "regionCode", "IN",
                "languageCode", props.language(),
                "units", "METRIC");
        JsonNode res = http.post().uri("/directions/v2:computeRoutes")
                .contentType(MediaType.APPLICATION_JSON)
                .header("X-Goog-Api-Key", props.apiKey())
                .header("X-Goog-FieldMask", "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline")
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
        return new Route(Math.round(km * 100) / 100.0, (int) Math.max(1, Math.ceil(seconds / 60.0)), points, "road");
    }

    private static Map<String, Object> waypoint(double lat, double lon) {
        return Map.of("location", Map.of("latLng", Map.of("latitude", lat, "longitude", lon)));
    }
}
