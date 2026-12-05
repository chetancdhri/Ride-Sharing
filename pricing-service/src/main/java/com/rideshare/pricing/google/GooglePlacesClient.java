package com.rideshare.pricing.google;

import com.fasterxml.jackson.databind.JsonNode;
import com.rideshare.pricing.places.Place;
import io.github.resilience4j.circuitbreaker.annotation.CircuitBreaker;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Google Places API (New) and Geocoding API, limited to India.
 * <ul>
 *   <li>search: Autocomplete. Suggestions carry a place id but no coordinates; the app asks for {@link #details}
 *       of the one picked. Both calls carry the same session token, which Google bills as one search.</li>
 *   <li>textSearch: every matching place (up to 20, with coordinates), to show more than autocomplete's 5.</li>
 *   <li>nearby: places around a point, nearest first.</li>
 *   <li>reverse: Geocoding API, the street address at a map pin.</li>
 * </ul>
 * Google's terms do not allow storing its place content, so these answers are not cached (place ids may be).
 */
@Component
public class GooglePlacesClient {

    /** Ids handed to the apps are prefixed so they can't be confused with anything else. */
    public static final String ID_PREFIX = "google:";

    private final RestClient places;
    private final RestClient geocode;
    private final GoogleMapsProperties props;

    public GooglePlacesClient(RestClient.Builder builder, GoogleMapsProperties props) {
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout((int) props.connectTimeout().toMillis());
        factory.setReadTimeout((int) props.readTimeout().toMillis());
        this.places = builder.clone().baseUrl(props.placesUrl()).requestFactory(factory).build();
        this.geocode = builder.clone().baseUrl(props.geocodeUrl()).requestFactory(factory).build();
        this.props = props;
    }

    public boolean enabled() {
        return props.enabled();
    }

    @CircuitBreaker(name = "googlePlaces")
    public List<Place> autocomplete(String query, Double lat, Double lon, int limit, String session) {
        Map<String, Object> body = new HashMap<>();
        body.put("input", query);
        body.put("includedRegionCodes", List.of("in"));
        body.put("regionCode", "in");
        body.put("languageCode", props.language());
        if (lat != null && lon != null) {
            body.put("locationBias", Map.of("circle", Map.of(
                    "center", Map.of("latitude", lat, "longitude", lon), "radius", 50_000.0)));
            body.put("origin", Map.of("latitude", lat, "longitude", lon));
        }
        if (session != null && !session.isBlank()) {
            body.put("sessionToken", session);
        }
        JsonNode res = places.post().uri("/v1/places:autocomplete")
                .contentType(MediaType.APPLICATION_JSON)
                .header("X-Goog-Api-Key", props.apiKey())
                .body(body).retrieve().body(JsonNode.class);
        List<Place> out = new ArrayList<>();
        if (res == null) return out;
        for (JsonNode s : res.path("suggestions")) {
            JsonNode p = s.path("placePrediction");
            if (p.isMissingNode() || p.path("placeId").asText().isEmpty()) continue;
            String name = p.path("structuredFormat").path("mainText").path("text").asText(p.path("text").path("text").asText());
            String rest = p.path("structuredFormat").path("secondaryText").path("text").asText("");
            String kind = p.path("types").path(0).asText("place").replace('_', ' ');
            out.add(new Place(name, rest, null, null, null, null, kind, "google", ID_PREFIX + p.path("placeId").asText()));
            if (out.size() >= limit) break;
        }
        return out;
    }

    /** Coordinates and address of a suggestion, or null if Google doesn't know it (or it isn't in India). */
    @CircuitBreaker(name = "googlePlaces")
    public Place details(String id, String session) {
        String placeId = id.startsWith(ID_PREFIX) ? id.substring(ID_PREFIX.length()) : id;
        if (!placeId.matches("[A-Za-z0-9_-]{10,300}")) {
            throw new IllegalArgumentException("Not a place id");
        }
        JsonNode p = places.get().uri(u -> {
                    u.path("/v1/places/{id}").queryParam("languageCode", props.language()).queryParam("regionCode", "in");
                    if (session != null && !session.isBlank()) u.queryParam("sessionToken", session);
                    return u.build(placeId);
                })
                .header("X-Goog-Api-Key", props.apiKey())
                .header("X-Goog-FieldMask", "id,displayName,formattedAddress,location,addressComponents,types")
                .retrieve().body(JsonNode.class);
        return p == null ? null : toPlace(p, placeId);
    }

    /** Fields asked for in text and nearby searches (they come with coordinates, so no details call is needed). */
    static final String LIST_MASK = "places.id,places.displayName,places.formattedAddress,places.location,"
            + "places.addressComponents,places.types";

    /**
     * Text Search: every place Google knows that matches the text (shops, offices, societies, streets…), up to
     * 20, with coordinates. Autocomplete stops at 5 suggestions; this fills the list. Inside India only.
     */
    @CircuitBreaker(name = "googlePlaces")
    public List<Place> textSearch(String query, Double lat, Double lon, int limit) {
        Map<String, Object> body = new HashMap<>();
        body.put("textQuery", query);
        body.put("regionCode", "in");
        body.put("languageCode", props.language());
        body.put("pageSize", Math.max(1, Math.min(limit, 20)));
        if (lat != null && lon != null) {
            body.put("locationBias", Map.of("circle", Map.of(
                    "center", Map.of("latitude", lat, "longitude", lon), "radius", 50_000.0)));
        } else {
            body.put("locationRestriction", Map.of("rectangle", Map.of(
                    "low", Map.of("latitude", 6.5, "longitude", 68.0), "high", Map.of("latitude", 37.2, "longitude", 97.5))));
        }
        return list(places.post().uri("/v1/places:searchText")
                .contentType(MediaType.APPLICATION_JSON)
                .header("X-Goog-Api-Key", props.apiKey())
                .header("X-Goog-FieldMask", LIST_MASK)
                .body(body).retrieve().body(JsonNode.class), limit);
    }

    /**
     * Places around a point, nearest first: what's at the pickup ("you are at …") and spots to choose from
     * before typing anything.
     */
    @CircuitBreaker(name = "googlePlaces")
    public List<Place> nearby(double lat, double lon, double radiusMeters, int limit) {
        Map<String, Object> body = new HashMap<>();
        body.put("maxResultCount", Math.max(1, Math.min(limit, 20)));
        body.put("rankPreference", "DISTANCE");
        body.put("regionCode", "in");
        body.put("languageCode", props.language());
        body.put("locationRestriction", Map.of("circle", Map.of(
                "center", Map.of("latitude", lat, "longitude", lon), "radius", Math.max(1, Math.min(radiusMeters, 50_000)))));
        return list(places.post().uri("/v1/places:searchNearby")
                .contentType(MediaType.APPLICATION_JSON)
                .header("X-Goog-Api-Key", props.apiKey())
                .header("X-Goog-FieldMask", LIST_MASK)
                .body(body).retrieve().body(JsonNode.class), limit);
    }

    private List<Place> list(JsonNode res, int limit) {
        List<Place> out = new ArrayList<>();
        if (res == null) return out;
        for (JsonNode p : res.path("places")) {
            Place place = toPlace(p, null);
            if (place != null) out.add(place);
            if (out.size() >= limit) break;
        }
        return out;
    }

    /** A Places (New) place object, or null if it has no location or isn't in India. */
    private static Place toPlace(JsonNode p, String fallbackId) {
        if (p.path("location").isMissingNode()) return null;
        Map<String, String> parts = components(p.path("addressComponents"), "longText");
        if (!"IN".equalsIgnoreCase(components(p.path("addressComponents"), "shortText").getOrDefault("country", "IN"))) {
            return null;
        }
        String id = p.path("id").asText(fallbackId == null ? "" : fallbackId);
        String name = p.path("displayName").path("text").asText("");
        return new Place(name, trimName(p.path("formattedAddress").asText(""), name), city(parts),
                parts.get("administrative_area_level_1"), p.path("location").path("latitude").asDouble(),
                p.path("location").path("longitude").asDouble(), p.path("types").path(0).asText("place").replace('_', ' '),
                "google", id.isEmpty() ? null : ID_PREFIX + id);
    }

    /** The street address at a pin; the pin itself stays exactly where it was dropped. */
    @CircuitBreaker(name = "googleGeocoding")
    public Place reverse(double lat, double lon) {
        JsonNode res = geocode.get().uri(u -> u.path("/maps/api/geocode/json")
                        .queryParam("latlng", String.format(Locale.ROOT, "%.6f,%.6f", lat, lon))
                        .queryParam("language", "en").queryParam("region", "in")
                        .queryParam("key", props.apiKey()).build())
                .retrieve().body(JsonNode.class);
        String status = res == null ? "EMPTY" : res.path("status").asText();
        if ("ZERO_RESULTS".equals(status)) return null;
        if (!"OK".equals(status)) {
            // REQUEST_DENIED / OVER_QUERY_LIMIT etc. count as failures for the breaker (the key or billing is wrong).
            throw new IllegalStateException("Geocoding " + status);
        }
        JsonNode best = res.path("results").path(0);
        Map<String, String> parts = components(best.path("address_components"), "long_name");
        String street = String.join(", ", nonBlank(
                (parts.getOrDefault("premise", "") + " " + parts.getOrDefault("street_number", "")).trim(),
                parts.getOrDefault("route", "")));
        String locality = first(parts.get("sublocality_level_1"), parts.get("sublocality"), parts.get("neighborhood"));
        String name = first(street, locality, city(parts), best.path("formatted_address").asText(""));
        return new Place(name, trimName(best.path("formatted_address").asText(""), name), city(parts),
                parts.get("administrative_area_level_1"), lat, lon,
                best.path("types").path(0).asText("address").replace('_', ' '), "google", null);
    }

    private static Map<String, String> components(JsonNode list, String field) {
        Map<String, String> out = new HashMap<>();
        for (JsonNode c : list) {
            String v = c.path(field).asText("");
            for (JsonNode t : c.path("types")) out.putIfAbsent(t.asText(), v);
        }
        return out;
    }

    private static String city(Map<String, String> parts) {
        return first(parts.get("locality"), parts.get("administrative_area_level_3"), parts.get("administrative_area_level_2"));
    }

    /** "Pune Junction, Agarkar Nagar, Pune, Maharashtra 411001, India" -> "Agarkar Nagar, Pune, Maharashtra 411001". */
    static String trimName(String formatted, String name) {
        Set<String> out = new LinkedHashSet<>();
        for (String s : formatted.split(",")) {
            String t = s.trim();
            if (!t.isEmpty() && !t.equalsIgnoreCase(name) && !t.equalsIgnoreCase("India")) out.add(t);
        }
        return String.join(", ", out);
    }

    private static List<String> nonBlank(String... values) {
        List<String> out = new ArrayList<>();
        for (String v : values) if (v != null && !v.isBlank()) out.add(v);
        return out;
    }

    private static String first(String... values) {
        for (String v : values) if (v != null && !v.isBlank()) return v;
        return null;
    }
}
