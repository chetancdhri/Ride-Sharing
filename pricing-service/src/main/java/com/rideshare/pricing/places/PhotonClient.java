package com.rideshare.pricing.places;

import com.fasterxml.jackson.databind.JsonNode;
import io.github.resilience4j.circuitbreaker.annotation.CircuitBreaker;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Photon geocoder (OpenStreetMap): search-as-you-type and reverse geocoding, limited to India.
 * Behind a circuit breaker so a slow or unreachable geocoder fails fast to the offline fallback.
 */
@Component
public class PhotonClient {

    private final RestClient http;
    private final PlacesProperties props;

    public PhotonClient(RestClient.Builder builder, PlacesProperties props) {
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout((int) props.connectTimeout().toMillis());
        factory.setReadTimeout((int) props.readTimeout().toMillis());
        this.http = builder.baseUrl(props.baseUrl()).requestFactory(factory)
                .defaultHeader("User-Agent", "safar-ride-platform/1.0").build();
        this.props = props;
    }

    /** Places matching `query`, nearest to (lat, lon) first when a location is given. */
    @CircuitBreaker(name = "geocoding")
    public List<Place> search(String query, Double lat, Double lon, int limit) {
        JsonNode body = http.get().uri(u -> {
            u.path("/api/").queryParam("q", query).queryParam("limit", Math.min(limit * 2, 20))
                    .queryParam("lang", "en").queryParam("bbox", props.bbox());
            if (lat != null && lon != null) {
                u.queryParam("lat", fmt(lat)).queryParam("lon", fmt(lon));
            }
            return u.build();
        }).retrieve().body(JsonNode.class);
        return parse(body, limit);
    }

    /** The address at (lat, lon), or null if there is nothing there in India. */
    @CircuitBreaker(name = "geocoding")
    public Place reverse(double lat, double lon) {
        JsonNode body = http.get().uri(u -> u.path("/reverse").queryParam("lat", fmt(lat)).queryParam("lon", fmt(lon))
                .queryParam("lang", "en").queryParam("limit", 1).build()).retrieve().body(JsonNode.class);
        List<Place> places = parse(body, 1);
        if (places.isEmpty()) {
            return null;
        }
        Place p = places.get(0);
        // Reverse geocoding finds the nearest feature; the pin stays exactly where it was put.
        return new Place(p.name(), p.address(), p.city(), p.state(), lat, lon, p.kind(), p.source());
    }

    static List<Place> parse(JsonNode body, int limit) {
        List<Place> out = new ArrayList<>();
        if (body == null) {
            return out;
        }
        Set<String> seen = new LinkedHashSet<>();
        for (JsonNode f : body.path("features")) {
            JsonNode p = f.path("properties");
            if (!"IN".equalsIgnoreCase(p.path("countrycode").asText())) {
                continue; // India only
            }
            JsonNode c = f.path("geometry").path("coordinates");
            if (c.size() < 2) {
                continue;
            }
            Place place = toPlace(p, c.get(1).asDouble(), c.get(0).asDouble());
            if (place.name().isBlank() || !seen.add(place.name() + "|" + place.address())) {
                continue; // the same street often comes back once per OSM way
            }
            out.add(place);
            if (out.size() >= limit) {
                break;
            }
        }
        return out;
    }

    private static Place toPlace(JsonNode p, double lat, double lon) {
        String house = text(p, "housenumber");
        String street = text(p, "street");
        String locality = first(text(p, "locality"), text(p, "district"));
        String city = first(text(p, "city"), text(p, "county"));
        String state = text(p, "state");
        String name = first(text(p, "name"),
                house.isEmpty() || street.isEmpty() ? "" : house + ", " + street, street, locality, city, state);

        Set<String> parts = new LinkedHashSet<>();
        for (String s : new String[]{house.isEmpty() ? street : house + ", " + street, locality, city, state, text(p, "postcode")}) {
            if (!s.isBlank() && !s.equalsIgnoreCase(name)) {
                parts.add(s);
            }
        }
        String kind = text(p, "osm_value").replace('_', ' ');
        return new Place(name, String.join(", ", parts), city, state, lat, lon,
                kind.isEmpty() ? text(p, "type") : kind, "osm");
    }

    private static String text(JsonNode n, String field) {
        return n.path(field).asText("").trim();
    }

    private static String first(String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) return v;
        }
        return "";
    }

    private static String fmt(double v) {
        return String.format(Locale.ROOT, "%.6f", v);
    }
}
